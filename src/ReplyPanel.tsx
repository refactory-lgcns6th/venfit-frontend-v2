import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { attributed, LinkForm, linking } from './LinkForm'
import type { Aim } from './notifications'
import { Panel } from './Panel'
import { QuoteView } from './QuoteView'
import type { Asking } from './ReinquiryForm'
import { linkedAt, newestFirst, notesOf, receivedOf, typeOf, type ReceivedMail, type Reply, type Unlinked } from './reply'
import { useDownload } from './useDownload'
import { changing } from './useQuoteSave'

type Props = {
  empNo: string
  rfqId: string
  rfqVendorId: string
  name: string
  needsReply: boolean // 업체의 질문에 담당자가 아직 답하지 않음
  unsure: boolean // 아직 확인하지 못한 회신이 있을 수 있음
  readOnly: boolean
  closed: boolean // 끝난 업무. 회신은 다른 견적요청에 연결할 수 있음
  asking: Asking
  aim?: Aim // 펼칠 견적
  changes: number // 대화에서 회신이 바뀌었을 수 있을 때마다 늘어남
  onAnswered: () => void
  onChanged: () => void // 업체 상태가 바뀌었거나 표도 볼 수 없게 됐을 수 있음
  onClose: () => void
  onSignedOut: () => void
}

// 답변했다고 표시하는 중이거나 방금 표시한 업체. 패널이나 카드를 새로 열어도 결과를 이어 봄. 실패하면 오류를 줌
// shortcut: 표시한 뒤 10초 동안 시작했거나 끝난 조회에서는 새 질문도 답한 것으로 보임, 질문에 번호가 생기면 번호로 비교함
export const marks = new Map<string, Promise<ApiError | undefined>>()

// U-059
export function ReplyPanel({ empNo, rfqId, rfqVendorId, name, needsReply, unsure, readOnly, closed, asking, aim, changes, onAnswered, onChanged, onClose, onSignedOut }: Props) {
  const [replies, setReplies] = useState<Reply[]>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const [answer, setAnswer] = useState<{ saving?: true; done?: true; error?: string }>({})
  const [fixes, setFixes] = useState(0)
  const [linked, setLinked] = useState<string>() // 방금 연결했거나 볼 수 없게 된 회신의 안내
  const top = useRef<HTMLDivElement>(null)
  const again = useRef<HTMLButtonElement>(null)
  const veiled = useRef(false) // 표도 가리게 했음. 다시 보이면 표도 다시 읽음

  useEffect(() => {
    const stop = new AbortController()
    if (document.activeElement === again.current) top.current!.focus({ preventScroll: true }) // 다시 조회하는 동안 버튼이 사라짐
    setState('loading')
    api<Reply[]>('GET', `/rfqs/${encodeURIComponent(rfqId)}/replies?${new URLSearchParams({ rfqVendorId })}`, { signal: stop.signal }).then(
      (list) => {
        // 늦은 조회면 다른 업체에 연결한 회신은 빼고 이 업체에 연결한 회신은 연결된 것으로 보임
        setReplies(newestFirst(list).filter((r) => attributed.get(r.mailMessageId)?.includes(rfqVendorId) !== false).map((r) => r.processStatus === 'LINK_WAIT' && attributed.has(r.mailMessageId) ? { ...r, processStatus: 'LINKED' } : r))
        setGone(undefined)
        setState('done')
        if (veiled.current) onChanged()
        veiled.current = false
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = goneOf(e, '이 회신을')
        setGone(gone)
        setState('failed')
        if (!gone) return
        setReplies(undefined)
        veiled.current = true
        onChanged()
      },
    )
    return () => stop.abort()
  }, [rfqId, rfqVendorId, changes, tries])

  useEffect(() => { // 패널을 닫았다 여는 사이 끝난 변경을 반영함. 다른 PDF로 읽으면 새 견적이 생김
    for (const done of changing.values()) void done.then(() => setTries((n) => n + 1))
  }, [])

  const reread = () => {
    if (top.current?.parentElement!.contains(document.activeElement)) top.current.focus({ preventScroll: true }) // 누른 버튼이 사라짐. 그사이 채팅을 쓰고 있으면 그대로 둠
    setLinked(undefined)
    setTries((n) => n + 1)
  }
  // 연결한 회신은 표시가 바뀌거나 이 업체의 목록에서 빠짐. 글을 주면 그대로 보여 줌
  const refresh = (to?: string[] | string) => {
    reread()
    setLinked(typeof to === 'string' ? to : !to ? '이미 연결됐거나 후보에서 빠진 회신이에요.' : to.includes(rfqVendorId) ? '회신을 연결했어요.' : '회신을 연결했어요. 고른 견적요청에서 볼 수 있어요.')
    if (Array.isArray(to)) marks.delete(rfqVendorId) // 질문으로 연결하면 답변이 다시 필요해짐
    setAnswer((now) => now.saving ? now : {})
    setReplies(undefined)
    onChanged()
  }

  // U-134. 다시 눌러도 결과가 같음
  const complete = () => {
    top.current!.focus({ preventScroll: true })
    marks.set(rfqVendorId, api('POST', `/rfq-vendors/${encodeURIComponent(rfqVendorId)}/buyer-reply/complete`, { body: {} }).then(
      () => { setTimeout(() => marks.delete(rfqVendorId), 10_000); return undefined },
      (e: ApiError) => { marks.delete(rfqVendorId); return e },
    ))
    void follow()
  }
  const follow = async () => {
    const mark = marks.get(rfqVendorId)
    if (!mark) return
    setAnswer({ saving: true })
    const e = await mark
    if (!e) {
      setAnswer({ done: true })
      return onAnswered()
    }
    if (e.code === 'AUTH_REQUIRED') return onSignedOut()
    setAnswer(e.code === 'NOT_FOUND' ? {} : { error: e.message })
    if (goneOf(e, '')) reread() // 회신도 볼 수 없게 됐는지 확인함
  }
  useEffect(() => {
    void follow()
    for (const { done } of linking.values()) void done.then(() => setTries((n) => n + 1)) // 연결하는 중에 읽은 목록은 연결 전의 것일 수 있음
  }, [])

  const quoted = replies?.find((r) => r.quoteIds.length) // 재문의는 가장 늦게 받은 견적을 근거로 씀
  return (
    <Panel title="업체 회신" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{name}</b>{!!replies?.length && <span>받은 회신 {replies.length}건</span>}</div>
      <div role="status" className="panel-state">
        {linked && !gone && <p>{linked}</p>}
        {state === 'loading' && !replies && <p className="muted">회신을 불러오고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (replies ? '최신 회신을 불러오지 못했어요.' : '회신을 불러오지 못했어요.')}</p>}
        {!gone && needsReply && <p>답변이 필요한 질문이 있어요. 답변은 메일에서 직접 보내 주세요.</p>}
        {!gone && !needsReply && answer.done && <p>답변한 것으로 표시했어요.</p>}
        {answer.saving && <p className="muted">저장하고 있어요.</p>}
        {!gone && needsReply && answer.error && <p className="err">{answer.error}</p>}
        {replies && unsure && <p>아직 확인하지 못한 회신이 있을 수 있어요. 확인할 때까지 미회신으로 처리하지 않고 독촉 메일도 보내지 않아요.</p>}
        {replies?.length === 0 && !unsure && state !== 'failed' && <p className="muted">아직 받은 회신이 없어요.</p>}
      </div>
      {needsReply && !readOnly && !closed && replies && <button type="button" className="btn btn-sec" disabled={answer.saving} onClick={complete}>답변했어요</button>}
      {state === 'failed' && (!gone || gone.again) && <button type="button" className="btn btn-sec" ref={again} onClick={reread}>다시 확인</button>}
      {!!replies?.length && (
        <ul className="evs">
          {replies.map((r) => (
            <ReplyItem key={r.mailMessageId} empNo={empNo} reply={r} here={rfqVendorId} readOnly={readOnly} onChanged={refresh} onSignedOut={onSignedOut}>
              {!!r.quoteIds.length && <QuoteView empNo={empNo} aim={aim && r.quoteIds.includes(aim.quoteId) ? aim : undefined} quoteIds={r.quoteIds} others={replies.flatMap((x) => x === r ? [] : x.quoteIds)} late={r.isLate} after={r.afterHandoff} label={`${receivedOf(r.receivedAt)} ${typeOf(r)}`} readOnly={readOnly} closed={closed} asking={r === quoted ? asking : undefined} changes={changes + fixes} onFixed={() => { setFixes((n) => n + 1); setTries((n) => n + 1) /* 다른 PDF로 읽으면 새 견적이 생김 */; onChanged() }} onGone={refresh} onSignedOut={onSignedOut} />}
            </ReplyItem>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// U-061
export function Files({ mailMessageId, attachments, onGone, onSignedOut }: { mailMessageId: string; attachments: Reply['attachments']; onGone: (text: string) => void; onSignedOut: () => void }) {
  const file = useDownload(onSignedOut, (gone) => onGone(gone.text))
  return (
    <>
      {attachments.map((a, i) => (
        <p key={i}>{a.name} {a.allowed
          ? <button type="button" className="link" aria-label={`${a.name} 내려받기`} aria-disabled={file.busy} onClick={() => void file.take(`/received-messages/${encodeURIComponent(mailMessageId)}/attachments/${i}`, a.name)}>내려받기</button>
          : <span className="muted">{a.blockedReason ?? '아직 열 수 없어요.'}</span>}</p>
      ))}
      {file.status}
    </>
  )
}

// 본문은 펼칠 때 불러옴(U-060). 어느 업체의 회신인지 모르는 목록(U-135)에서는 here가 비고 첨부도 본문과 함께 옴
export function ReplyItem({ empNo, reply, here, readOnly, onChanged, onSignedOut, children }: { empNo: string; reply: Reply | Unlinked; here: string; readOnly: boolean; onChanged: (to?: string[] | string) => void; onSignedOut: () => void; children?: ReactNode }) {
  const [open, setOpen] = useState(linking.has(reply.mailMessageId)) // 연결하는 중이면 결과를 이어 보게 펼침
  const [mail, setMail] = useState<ReceivedMail>()
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const toggle = useRef<HTMLButtonElement>(null)
  const unlinked = 'candidateBindings' in reply
  const type = unlinked ? reply.subject || '제목 없음' : typeOf(reply)
  const when = receivedOf(reply.receivedAt)
  const linkable = reply.processStatus === 'LINK_WAIT' && !readOnly
  useEffect(() => void linking.get(reply.mailMessageId)?.done.then(({ to, error, signedOut }) => signedOut ? onSignedOut() : !error && onChanged(to)), [])
  const label = open ? '본문 접기' : linkable ? '본문 보고 연결하기' : '본문 보기'

  useEffect(() => {
    if (!open) return
    const stop = new AbortController()
    setMail(undefined) // 열 때마다 볼 수 있는지 다시 확인함
    setFailed(false)
    api<ReceivedMail>('GET', `/received-messages/${encodeURIComponent(reply.mailMessageId)}`, { signal: stop.signal }).then(
      // 목록을 읽은 뒤 연결됐거나 후보에서 빠졌으면 후보가 없음. 목록을 다시 읽음
      (m) => linkable && !m.candidateBindings.length && (!unlinked || m.rfqVendorId) ? onChanged(linkedAt(m.rfqVendorId, unlinked ? reply.candidateBindings : [])) : setMail(m),
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = goneOf(e, '그 회신을')
        if (gone) return onChanged(linkable && e.code === 'NOT_FOUND' ? undefined : gone.text) // 연결 전의 회신은 다른 담당자가 연결해도 볼 수 없게 됨
        setFailed(true)
      },
    )
    return () => stop.abort()
  }, [open, tries])

  return (
    <li className="ev">
      <div className="ev-top">{type}<span className="ev-side">{when}</span></div>
      {unlinked ? <p className="muted">보낸 사람 {reply.sender || '확인 안 됨'}</p> : notesOf(reply).map((n) => <p className="muted" key={n}>{n}</p>)}
      {!unlinked && <Files mailMessageId={reply.mailMessageId} attachments={reply.attachments} onGone={onChanged} onSignedOut={onSignedOut} />}
      {children}
      <p><button type="button" className="link" ref={toggle} aria-expanded={open} aria-label={`${when} ${type} ${label}`} onClick={() => setOpen(!open)}>{label}</button></p>
      <div role="status">
        {open && !mail && !failed && <p className="muted">본문을 불러오고 있어요.</p>}
        {open && failed && <p className="err">본문을 불러오지 못했어요.</p>}
      </div>
      {open && failed && <p><button type="button" className="link" onClick={() => { toggle.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button></p>}
      {open && mail && (
        <>
          <div className="doc">
            {!unlinked && <p><b>{mail.subject || '제목 없음'}</b></p>}
            {!unlinked && <p className="muted">보낸 사람 {mail.sender || '확인 안 됨'}</p>}
            <p>{mail.bodyText?.trim() || '본문에 쓴 글이 없어요.'}</p>
          </div>
          {unlinked && <Files mailMessageId={reply.mailMessageId} attachments={mail.attachments} onGone={onChanged} onSignedOut={onSignedOut} />}
          {linkable && <LinkForm empNo={empNo} mailMessageId={reply.mailMessageId} candidates={mail.candidateBindings} here={here} onLinked={onChanged} onSignedOut={onSignedOut} />}
        </>
      )}
    </li>
  )
}
