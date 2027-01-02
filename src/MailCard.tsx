import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { api, ApiError, goneOf, type Gone } from './api'
import { Card } from './Card'
import { legalOf, legalRefusedOf } from './legal'
import { LegalCard, LegalResult } from './LegalCard'
import { checkedOf, editOf, failedWith, isBehind, isCurrent, isEnded, isSaved, noticeOf, notSent, outdated, refusedOf, renewable, resolutionOf, resolvedOf, sentOf, unresolvedOf, withDecision, withSaved, type Edit, type Found, type Mail, type Result, type Send } from './mail'
import { Panel } from './Panel'
import { ResolveForm } from './ResolveForm'
import { keyFor, unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'
import { useResult } from './useResult'

type Props = {
  empNo: string
  name: string
  what: '견적요청' | '재문의' | '협상' | '통지'
  draftId: string
  changes: number // 대화에서 메일이 바뀌었을 수 있을 때마다 늘어남
  readOnly: boolean
  closed?: string // 끝난 업무면 그 이유
  onlyPanel: boolean // 이미 보낸 메일은 전문만 보여 줌
  opened: boolean // 전문 패널이 열려 있음
  onOpen: (by: HTMLElement) => void
  onClose: () => void
  onStay: () => void
  onSent: () => void // 발송 상태가 바뀌었을 수 있음
  onDropped?: (text: string) => void // 협상 목표가 바뀌어 이 초안이 닫힘
  onRemove?: () => void // 이 업체를 견적요청 대상에서 뺌. 보내기 전에만 있음
  onSignedOut: () => void
}
type Said = { text: string; error?: true; status?: Result['status']; revoking?: true }
type Done = Said & { mail?: Mail; saved?: true } // mail은 응답을 반영한 메일

const keys = new Map<string, string>() // 승인의 요청 키. 응답을 못 받고 떠났다 와서 다시 눌러도 한 번만 나가게 화면 밖에 둠
const working = new Map<string, { what: string; done: Promise<Done | undefined> }>() // 초안마다 보내거나 저장하는 중인 일. 다른 대화에 다녀와도 결과를 알게 화면 밖에 둠
const ended = new Set<string>() // ERP에서 종결돼 다시 승인할 수 없는 초안. 메일 조회로는 알 수 없어 떠났다 와도 남게 함

// 조회(U-052)할 때마다 받는 사람을 ERP와 다시 비교함
export function MailCard({ empNo, name, what, draftId, changes, readOnly, closed, onlyPanel, opened, onOpen, onClose, onStay, onSent, onDropped, onRemove, onSignedOut }: Props) {
  const [mail, setMail] = useState<Mail>()
  const [send, setSend] = useState<Send | 'failed'>() // 지금 판의 마지막 발송
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const path = `/mail-drafts/${encodeURIComponent(draftId)}`
  const [edit, setEdit] = useState<Edit | undefined>(() => JSON.parse(unsentOf(empNo, path) || 'null') ?? undefined) // 떠나기 전에 고치던 값
  const typed = useRef(edit) // 메일을 읽는 동안 더 쓴 글도 앎
  const [found, setFound] = useState<Found | undefined>(() => JSON.parse(unsentOf(empNo, `${path}/resolve`) || 'null') ?? undefined) // 직접 정하는 발송 결과
  const [doing, setDoing] = useState<string>() // 저장하거나 보내는 중
  const [said, setSaid] = useState<Said>()
  const [reviewing, setReviewing] = useState(false) // 법률 근거를 검토하는 중
  const sure = useRef<HTMLDialogElement>(null) // 되돌릴 수 없는 일을 하기 전에 묻는 창
  const [ask, setAsk] = useState<{ title: string; text: string; yes: string; at: number; path?: string; go: (reason: string) => void }>() // path가 있으면 그 이름으로 남겨 둔 사유도 받음
  const [reason, setReason] = useState('')
  const { box, live } = useResult<HTMLElement>(!onlyPanel && said)
  const top = useRef<HTMLDivElement>(null) // 패널의 제목 줄
  const behind = useRef(false) // 메일을 처리했거나 표도 가리게 해서, 메일을 읽은 뒤 표도 다시 읽음
  const id = useId()

  const write = (next?: Edit) => {
    typed.current = next
    setEdit(next)
  }
  const change = (next?: Edit) => {
    write(next)
    keepUnsent(empNo, path, next ? JSON.stringify(next) : '')
  }
  const changeFound = (next?: Found) => {
    setFound(next)
    keepUnsent(empNo, `${path}/resolve`, next ? JSON.stringify(next) : '')
  }
  const keyOf = ({ versionNo, payloadHash }: Mail) => `${draftId} ${versionNo} ${payloadHash}`

  useEffect(() => {
    const stop = new AbortController()
    if (document.activeElement?.matches('.panel-body > .btn')) top.current?.focus({ preventScroll: true }) // 다시 조회하는 동안 버튼이 사라짐
    setState('loading')
    const failed = (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      return true
    }
    // U-117. 늦거나 읽지 못해도 메일은 볼 수 있게 함
    const readSend = (m: Mail) => {
      const query = new URLSearchParams({ targetType: 'DRAFT_VERSION', targetId: m.draftVersionId, limit: '1' })
      api<Send[]>('GET', `/executions?${query}`, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]) }).then(
        ([last]) => {
          setSend(noticeOf(m).waiting && !isCurrent(m, last) ? 'failed' : last) // 앞선 발송을 확인하거나 철회하지 않게 함
          if (last && failedWith(last, keys.get(keyOf(m)))) keys.delete(keyOf(m)) // 다음 승인은 새 요청임
        },
        (e: ApiError) => { if (failed(e)) setSend('failed') },
      )
    }
    const read = async () => {
      for (let tries = 0; tries < 3; tries++) {
        if (tries) await new Promise((r) => setTimeout(r, 1000))
        const data = await api<Mail>('GET', path, { signal: stop.signal })
        if (!mail || !isBehind(data, mail, tries === 2)) return data
      }
      throw new ApiError('OUTDATED', '')
    }
    read().then(
      (data) => {
        setMail(data)
        setGone(undefined)
        setSend((now) => noticeOf(data).waiting && now !== 'failed' && isCurrent(data, now) ? now : undefined) // 다시 읽는 동안 쓰던 칸이 사라지지 않게 함
        if (data.approvals.length && (noticeOf(data).waiting || noticeOf(data).unsent)) readSend(data)
        setState('done')
        if (behind.current || (data.status === 'CLOSED' && !closed)) onSent() // 그사이 품목이 삭제됐을 수 있어 이유를 다시 읽게 함
        behind.current = false
        if (typed.current && isSaved(data, typed.current)) {
          change()
          setSaid({ text: '저장했어요.' })
        }
      },
      (e: ApiError) => {
        if (!failed(e)) return
        const gone = goneOf(e, '이 메일을')
        setGone(gone)
        setState('failed')
        if (gone) {
          setMail(undefined)
          setSend(undefined)
          behind.current = true
        }
        if (behind.current) onSent() // 표도 바뀌었거나 볼 수 없게 됐을 수 있음
      },
    )
    return () => stop.abort()
  }, [draftId, changes, tries])

  // 다른 대화에 다녀온 새 카드도 앞 카드가 시작한 일의 끝을 기다림
  const follow = () => {
    const now = working.get(draftId)
    if (!now) return
    setDoing(now.what)
    setSaid(undefined)
    void now.done.then((result) => {
      setDoing(undefined)
      if (!result) return
      if (result.saved) write()
      if (result.mail) setMail(result.mail)
      setSaid(result)
      behind.current = true
      setTries((n) => n + 1) // 실패해도 이미 처리됐거나 메일의 상태가 바뀌었을 수 있음
    })
  }
  useEffect(follow, [])

  const run = (what: string, work: () => Promise<Done>, failed: (e: ApiError) => string) => {
    onStay()
    box.current?.focus({ preventScroll: true }) // 누른 버튼이 막히거나 사라짐
    const done = work().catch((e: ApiError): Done | undefined => {
      if (e.code === 'AUTH_REQUIRED') onSignedOut()
      else return { text: e.code === 'NOT_FOUND' ? '대상을 볼 수 없어 처리하지 않았어요.' : failed(e), error: true }
    }).finally(() => working.delete(draftId))
    working.set(draftId, { what, done })
    follow()
  }

  // U-053
  const save = (m: Mail, sent: Edit) => run('저장하고 있어요.', async () => {
    const { to, subject, body } = sent
    const saved = await api<{ versionNo: number; payloadHash: string }>('PATCH', path, { body: { ...(to && { to: [to] }), subject, body }, ifMatch: m.payloadHash! })
    keepUnsent(empNo, path, '')
    return { text: '저장했어요.', saved: true, mail: withSaved(m, sent, saved) }
  }, ({ code, message }) => code === 'RECIPIENT_NOT_ALLOWED' ? '이 주소로는 보낼 수 없어요. 주소를 확인해 주세요. 사내 주소는 넣을 수 없어요.' : code === 'VERSION_MISMATCH' ? '다른 곳에서 먼저 바뀐 메일이라 저장하지 않았어요.' : code === 'ALREADY_SENT' || code === 'LINE_CLOSED' ? '그사이 보냈거나 끝난 메일이라 저장하지 않았어요. 지금 표시된 상태를 확인해 주세요.' : message)

  // U-126
  const acknowledge = (m: Mail) => run('저장하고 있어요.', async () => {
    const { fallbackAckAt } = await api<{ fallbackAckAt: string }>('POST', `/draft-versions/${encodeURIComponent(m.draftVersionId)}/fallback-review/acknowledge`, { body: { payloadHash: m.payloadHash } })
    return { text: '내용을 확인했다고 저장했어요.', mail: { ...m, fallbackAckAt } }
  }, ({ code, message }) => code === 'VERSION_MISMATCH' ? '그사이 메일이 바뀌었어요. 지금 내용을 다시 확인해 주세요.' : message)

  // U-080
  const ackLegal = (m: Mail, note: string) => run('저장하고 있어요.', async () => {
    await api('POST', `${path}/legal-review/acknowledge`, { body: { versionNo: m.versionNo, payloadHash: m.payloadHash, ...(note && { note }) } })
    keepUnsent(empNo, `${path}/legal-review ${m.draftVersionId}`, '')
    return { text: '사유를 확인했다고 저장했어요. 메일은 아직 나가지 않았어요.', mail: { ...m, status: 'APPROVAL_WAIT' } }
  }, (e) => unsure(e) ? '저장됐는지 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.' : legalRefusedOf(e).text)

  // U-054
  const approve = (m: Mail) => run('메일을 보내고 있어요.', async () => {
    const about = keyOf(m)
    let again = false // 나가지 않은 것이 확실할 때만 다음 승인을 새 요청으로 보냄
    try {
      const { approvalId, status } = await api<{ approvalId: string; status: string }>('POST', `${path}/approve`, { body: { versionNo: m.versionNo, approvedPayloadHash: m.payloadHash }, idempotencyKey: keyFor(keys, about) })
      const sent = sentOf(status)
      again = !!sent.error
      return { ...sent, mail: withDecision(m, sent.status, approvalId, 'APPROVED') }
    } catch (e) {
      again = renewable(e as ApiError)
      if (isEnded(e as ApiError)) ended.add(draftId)
      if ((e as ApiError).code === 'TARGET_NOT_APPROVED') onDropped?.(refusedOf(e as ApiError))
      throw e
    } finally {
      if (again) keys.delete(about)
    }
  }, refusedOf)

  // U-058
  const check = (m: Mail, { executionId }: Send) => run('발송 결과를 확인하고 있어요.', async () => {
    const checked = checkedOf((await api<{ status: string }>('POST', `/mail-sends/${encodeURIComponent(executionId)}/reconcile`, { body: {}, idempotencyKey: crypto.randomUUID() })).status)
    return { ...checked, mail: { ...m, status: checked.status } }
  }, ({ message }) => message)

  // U-148
  const resolve = (m: Mail, last: Send, found: Found) => run('저장하고 있어요.', async () => {
    const target = `/mail-sends/${encodeURIComponent(last.executionId)}/resolve`
    const body = resolutionOf(found, last)
    let settled = true
    try {
      const { status, erpLookupStatus } = await api<{ status: string; erpLookupStatus: string }>('POST', target, { body, idempotencyKey: keyFor(keys, target + JSON.stringify(body)) })
      if (notSent(status)) keys.delete(keyOf(m)) // 다음 승인은 새 요청임
      const resolved = resolvedOf(status, !!found.sent, erpLookupStatus, !!closed)
      return { ...resolved, mail: { ...m, status: resolved.status } }
    } catch (e) {
      settled = (e as ApiError).code === 'ALREADY_COMPLETED'
      throw e
    } finally {
      if (settled) keepUnsent(empNo, `${path}/resolve`, '')
    }
  }, unresolvedOf)

  // U-055, U-056
  const decide = (kind: 'reject' | 'revoke', m: Mail, target: string, body: { reason: string }) => run('저장하고 있어요.', async () => {
    let settled = true
    try {
      const { approvalId, decision } = await api<{ approvalId: string; decision: string }>('POST', `${target}/${kind}`, { body })
      return kind === 'reject' ? { text: '메일을 거절했어요.', mail: withDecision(m, 'WRITING', approvalId, decision) } : { text: '승인을 철회했어요.', mail: withDecision(m, 'APPROVAL_WAIT', approvalId, decision) }
    } catch (e) {
      settled = (e as ApiError).code === 'ALREADY_SENT'
      if (settled && kind === 'revoke') return { text: '이미 나갔을 수 있어서 바로 철회하지 못했어요.', error: true, revoking: true }
      throw e
    } finally {
      if (settled) keepUnsent(empNo, `${path}/${kind}`, '')
    }
  }, (e) => unsure(e) ? `${kind === 'reject' ? '거절이' : '철회가'} 전해졌는지 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.`
    : e.code === 'ALREADY_SENT' ? '이미 발송을 시작했거나 끝난 메일이라 거절할 수 없어요.' : e.message)

  const confirm = (title: string, text: string, yes: string, go: (reason: string) => void, path?: string) => {
    setAsk({ title, text, yes, at: Date.now(), path, go })
    setReason(path ? unsentOf(empNo, path) : '')
    sure.current!.showModal()
  }

  const notice = mail && noticeOf(mail)
  const lost = send === 'failed'
  const last = lost ? undefined : send
  const over = ended.has(draftId)
  const writable = !readOnly && !closed && !over // 끝난 업무여도 이미 승인한 메일의 결과는 확인할 수 있음
  const editing = notice?.editable && writable ? edit : undefined
  const resolvable = !readOnly && notice?.waiting && last?.status === 'UNKNOWN' // 철회를 요청했거나 끝난 업무여도 정할 수 있음
  const deciding = resolvable && found?.of === last.executionId ? found : undefined
  const moved = editing && editing.base !== mail!.payloadHash
  const locked = !!doing || state === 'loading'
  const stale = locked || state === 'failed'
  const unwritten = what !== '견적요청' && !closed && mail?.status === 'WRITING' && !notice!.rejected // 다른 곳에서 쓰는 중이거나 끝까지 쓰지 못함
  const again = (!gone || gone.again) && (state === 'failed' || notice?.uncertain || lost || unwritten)
  const reread = () => {
    onStay()
    setSaid(undefined)
    setTries((n) => n + 1)
  }
  const problem = state === 'failed' && <p className="err">{gone?.text ?? (mail ? '최신 메일을 불러오지 못했어요.' : '메일을 불러오지 못했어요.')}</p>
  const title = `${name} ${what} 메일${mail?.payloadHash ? ` v${mail.versionNo}` : ''}`
  const full = opened && (
    <Panel title="메일 전문" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{name}{mail?.payloadHash && ` · v${mail.versionNo}`}</b>{notice && <span>{notice.status} · 받는 사람 {mail.to.join(', ') || '없음'}</span>}</div>
      <div role="status" className="panel-state">{state === 'loading' && !mail && <p className="muted">메일을 불러오고 있어요.</p>}{problem}</div>
      {onlyPanel && again && <button type="button" className="btn btn-sec" disabled={locked} onClick={reread}>다시 확인</button>}
      {mail?.payloadHash && <div className="doc"><p><b>{mail.subject}</b></p><p>{mail.body}</p></div>}
      {!!mail?.attachments.length && <p className="muted">첨부 {mail.attachments.length}개</p>}
      {onlyPanel && mail?.legalReview && <section className="panel-part"><h3 className="panel-sec">법률 근거 검토</h3><LegalResult review={mail.legalReview} /></section>}
    </Panel>
  )
  if (onlyPanel) return full

  const field = (name: 'to' | 'subject' | 'body') => ({ id: id + name, value: editing![name], readOnly: !!doing, onChange: (e: { target: { value: string } }) => change({ ...editing!, [name]: e.target.value }) })
  // 한글을 조합하는 중이거나 길게 누른 Enter로 저장되지 않게 함
  const noEnter = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.repeat || e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }
  const word = said && !(mail && state === 'done' && (outdated(mail, said) || said.revoking && noticeOf(mail).unsent)) ? said : undefined
  const legal = mail && legalOf(mail)
  const told = (
    <div className="card-note" ref={live} role="status">
      {word && <p className={word.error ? 'err' : undefined}>{word.text}</p>}
      {word?.revoking && notice?.waiting && state === 'done' && <p>철회 요청은 남겼어요. 아직 나가지 않은 메일이면 보내지 않아요. 발송 결과를 확인해 주세요.</p>}
      {doing && <p>{doing}</p>}
      {moved && state === 'done' && <p>고치는 동안 저장된 메일이 바뀌었어요. 전문 보기에서 지금 저장된 메일을 확인해 주세요. 저장하면 지금 쓴 내용으로 바뀌어요.</p>}
      {state === 'loading' && !doing && !mail && <p>메일을 불러오고 있어요.</p>}
      {problem}
      {notice?.waiting && !word && !doing && <p>메일이 나갔는지 아직 확인하지 못했어요. 확인될 때까지 다시 보내지 않아요.</p>}
      {lost && state === 'done' && <p className="err">발송 이력을 불러오지 못했어요.</p>}
      {notice?.unsent && last && notSent(last.status) && !word && !doing && <p className="err">지난번에 승인한 메일은 나가지 않았어요.</p>}
      {what === '통지' && notice?.unsent && last && notSent(last.status) && !doing && <p>ERP에서 견적요청을 이미 취소했다면 이 메일은 보낼 수 없어요. ERP에서 견적요청 상태를 확인해 주세요.</p>}
      {unwritten && !doing && <p>아직 다 쓰지 못한 초안이에요. 다시 확인해도 그대로면 {{ 협상: '협상 목표', 재문의: '업체 회신의 견적 내용', 통지: '통지 메일 카드' }[what]}에서 다시 만들어 주세요.</p>}
      {what === '견적요청' && notice?.empty && !doing && <p>아직 내용이 없는 초안이에요. 이 업체를 견적요청 대상에서 뺐다가 다시 골라 주세요.</p>}
      {writable && !editing && !doing && (legal?.asking || legal?.needsAck) && <p>아래에서 법률 근거 검토를 마쳐야 보낼 수 있어요.</p>}
      {notice?.hold && <p>보류 중이에요. 사유: {notice.hold}</p>}
      {over && !closed && !word?.error && notice?.unsent && <p>ERP에서 종결된 구매요청이라 이 메일은 보낼 수 없어요.</p>}
      {writable && notice?.rejected && <p>거절한 초안이에요. 고쳐서 저장하면 다시 승인할 수 있어요.</p>}
      {writable && notice?.reapproval && <p>{notice.reapproval}</p>}
      {!closed && notice?.fallback && <p>{notice.fallback}</p>}
      {!editing && notice?.waiting && !readOnly && last && !doing && <p>{closed ? '끝난 업무라 ERP에서 아직 보내지 않은 메일이면 보내지 않아요.' : 'ERP에서 아직 보내지 않은 메일이면 이어서 보내요. 철회를 요청했으면 보내지 않아요.'}</p>}
    </div>
  )
  return (
    <>
      <Card title={editing ? `${name} · 메일 고치기` : title} meta={notice && !notice.empty && (editing ? `v${mail!.versionNo} · 저장 전` : notice.status)} box={box} linked={opened}
        end={mail?.payloadHash && <button type="button" className="link" aria-pressed={opened} aria-label={`${title} 전문 보기`} onClick={(e) => onOpen(e.currentTarget)}>{opened ? '오른쪽에 전문' : '전문 보기'}</button>}>
        {editing ? (
          <form className="act" aria-label={`${name} 메일 고치기`} onSubmit={(e) => { e.preventDefault(); if (!locked) save(mail!, editing) }}>
            <div className="card-body stack">
              <div className="field"><label htmlFor={id + 'to'}>받는 사람</label><input {...field('to')} type="email" required={!!mail!.to.length} autoComplete="off" onKeyDown={noEnter} /></div>
              <div className="field"><label htmlFor={id + 'subject'}>제목</label><input {...field('subject')} required autoComplete="off" onKeyDown={noEnter} /></div>
              <div className="field"><label htmlFor={id + 'body'}>본문</label><textarea {...field('body')} required rows={12} /></div>
            </div>
            {told}
            <div className="card-foot">
              <button type="submit" className="btn btn-pri" disabled={locked || !editing.subject.trim() || !editing.body.trim()}>저장</button>
              <button type="button" className="btn btn-sec" disabled={!!doing} onClick={() => { change(); setSaid(undefined); box.current!.focus({ preventScroll: true }) }}>고치지 않기</button>
              <span className="note">저장한 뒤 승인해야 메일이 나가요.</span>
            </div>
          </form>
        ) : (
          <div className="act">
            {mail?.payloadHash && (
              <dl className="card-body kv">
                <dt>받는 사람</dt><dd>{mail.to.join(', ') || <span className="v warn">확인 필요</span>}{notice!.recipient && <small>{notice!.recipient}</small>}</dd>
                <dt>제목</dt><dd>{mail.subject}</dd>
                <dt>본문</dt><dd>{mail.body.split('\n').find((l) => l.trim())}</dd>
              </dl>
            )}
            {told}
            <div className="card-foot">
              {again && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => { box.current!.focus({ preventScroll: true }); reread() }}>다시 확인</button>}
              {writable && notice?.needsAck && !notice.empty && <button type="button" className="btn btn-pri" disabled={stale} onClick={() => acknowledge(mail!)}>내용을 확인했어요</button>}
              {writable && notice?.sendable && !reviewing && <button type="button" className="btn btn-pri" disabled={stale} onClick={() => confirm('이 메일을 보낼까요?', `${mail!.to.join(', ')} 주소로 바로 나가고 되돌릴 수 없어요.`, '보내기', () => approve(mail!))}>승인하고 보내기</button>}
              {!readOnly && notice?.waiting && last && <button type="button" className="btn btn-pri" disabled={stale} onClick={() => check(mail!, last)}>발송 결과 확인</button>}
              {!readOnly && notice?.waiting && last && <button type="button" className="btn btn-sec" disabled={stale} onClick={() => confirm('승인을 철회할까요?', '아직 나가지 않은 메일이면 보내지 않아요. 이미 나간 메일은 되돌릴 수 없어요.', '철회하기', (reason) => decide('revoke', mail!, `/mail-approvals/${encodeURIComponent(last.approvalId)}`, { reason }), `${path}/revoke`)}>승인 철회</button>}
              {resolvable && !deciding && <button type="button" className="btn btn-sec" disabled={stale} onClick={() => { onStay(); changeFound({ of: last.executionId, sentAt: '', messageId: '', closed: false, note: '' }); setSaid(undefined); box.current!.focus({ preventScroll: true }) }}>결과 직접 정하기</button>}
              {writable && notice?.editable && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => { onStay(); write(editOf(mail!)); setSaid(undefined); box.current!.focus({ preventScroll: true }) }}>고치기</button>}
              {writable && notice?.rejectable && <button type="button" className="btn btn-sec" disabled={stale} onClick={() => confirm('이 메일을 거절할까요?', '업체에 보내지 않아요. 고쳐서 저장하면 다시 승인할 수 있어요.', '거절하기', (reason) => decide('reject', mail!, path, { reason }), `${path}/reject`)}>거절하기</button>}
              {onRemove && notice?.unsent && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => confirm('이 업체를 대상에서 뺄까요?', '초안도 닫히고, 닫힌 초안은 되살릴 수 없어요.', '빼기', onRemove)}>대상에서 빼기</button>}
            </div>
            {deciding && last && <ResolveForm name={name} send={last} found={deciding} doing={!!doing} locked={stale} onChange={changeFound} onSave={() => resolve(mail!, last, deciding)} onClose={() => { changeFound(); box.current!.focus({ preventScroll: true }) }} />}
          </div>
        )}
        {full}
        <dialog ref={sure} aria-labelledby={id + 'ask'} onClose={() => setAsk(undefined)}>
          <h2 id={id + 'ask'}>{ask?.title}</h2>
          <p>{ask?.text}</p>
          <form onSubmit={(e) => {
            e.preventDefault()
            if (Date.now() - ask!.at < 500) return // 창을 여는 단추를 두 번 눌러 바로 넘어가지 않게 함
            sure.current!.close()
            ask!.go(reason.trim())
          }}>
            {ask?.path && (
              <div className="field">
                <label htmlFor={id + 'why'}>사유</label>
                <input id={id + 'why'} value={reason} required autoFocus autoComplete="off" onChange={(e) => { setReason(e.target.value); keepUnsent(empNo, ask.path, e.target.value) }} onKeyDown={noEnter} />
              </div>
            )}
            <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
            <button type="submit" className="btn btn-pri" disabled={!!ask?.path && !reason.trim()}>{ask?.yes}</button>
          </form>
        </dialog>
      </Card>
      {!gone && legal?.shown && (
        <LegalCard key={mail!.draftVersionId} empNo={empNo} name={name} path={path} mail={mail!} writable={writable && !editing} locked={stale} onReviewing={setReviewing} onAccepted={() => setMail((m) => m && { ...m, status: 'LEGAL_REVIEW', legalReview: null })} onChanged={() => setTries((n) => n + 1)}
          onRefused={(text) => setSaid({ text, error: true })} onAck={(note) => ackLegal(mail!, note)} onLeave={() => box.current?.focus({ preventScroll: true })} onStay={() => { onStay(); setSaid(undefined) }} onSignedOut={onSignedOut} />
      )}
    </>
  )
}
