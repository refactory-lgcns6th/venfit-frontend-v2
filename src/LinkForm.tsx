import { useEffect, useId, useRef, useState } from 'react'
import { api, goneOf, type ApiError } from './api'
import { FindRfq } from './FindRfq'
import { labelOf, linkedAt, mergeFound, TYPES, unpicked, type Candidate, type Found, type Item, type ReceivedMail } from './reply'
import { unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'

type Props = { empNo: string; mailMessageId: string; candidates: Candidate[]; here: string; onLinked: (to?: string[] | string) => void; onSignedOut: () => void }

type Done = { to?: string[] | string; error?: string; signedOut?: true }
// 연결하거나 빼는 중인 회신. 패널이나 화면을 새로 열어도 진행과 결과를 이어 보고, 끝나기 전에 다른 곳에 연결하지 않게 함
export const linking = new Map<string, { what: string; removing: boolean; done: Promise<Done> }>()
export const attributed = new Map<string, string[] | undefined>() // 연결된 회신과 연결한 업체(모르면 비움). 되돌릴 수 없으므로 늦은 조회에 연결 전으로 나와도 다시 묻지 않음

// 어느 견적요청의 회신인지 담당자가 정함(U-062). 아닌 후보는 뺄 수 있음(U-149). 후보가 없으면 구매요청 번호로 찾아 고름
export function LinkForm({ empNo, mailMessageId, candidates, here, onLinked, onSignedOut }: Props) {
  const [items, setItems] = useState<Map<string, Item>>()
  const [found, setFound] = useState<Found[]>([]) // 후보가 없을 때 찾은 업체
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const pickedNow = useRef(picked) // 찾는 동안 바꾼 선택도 결과를 합칠 때 씀
  pickedNow.current = picked
  const [type, setType] = useState('')
  const [saving, setSaving] = useState<string>()
  const [error, setError] = useState<string>()
  const [removing, setRemoving] = useState(false) // 빼기의 진행과 오류는 누른 곳에 가까운 제목 아래에 보임
  const [ask, setAsk] = useState<{ candidate: Candidate; at: number }>() // 뺄지 묻는 후보
  const [reason, setReason] = useState('')
  const sure = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const id = useId()

  // 같은 업체에 여러 품목을 요청했을 수 있어 U-051로 품목을 함께 보여 줌
  useEffect(() => {
    const stop = new AbortController()
    setFailed(false)
    Promise.all([...new Set(candidates.map((c) => c.rfqId))].map(async (rfqId) => [rfqId, await api<Item>('GET', `/rfqs/${encodeURIComponent(rfqId)}`, { signal: stop.signal })] as const)).then((list) => setItems(new Map(list)), (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e, '후보의 견적요청을')
      if (gone && !linking.has(mailMessageId)) return onLinked(gone.text) // 지금 볼 수 있는 후보만 남게 회신을 다시 읽음. 연결하는 중에는 끝난 뒤 다시 읽음
      setFailed(true)
    })
    return () => stop.abort()
  }, [tries])

  // ALREADY_ATTRIBUTED. 어디에 연결됐는지 읽지 못해도 회신은 다시 읽음
  const already = async (): Promise<Done> => {
    attributed.set(mailMessageId, undefined)
    try {
      const { rfqVendorId } = await api<ReceivedMail>('GET', `/received-messages/${encodeURIComponent(mailMessageId)}`)
      return { to: linkedAt(rfqVendorId, [...candidates.map((c) => ({ ...c, item: items?.get(c.rfqId) })), ...found]) }
    } catch (e) {
      return (e as ApiError).code === 'AUTH_REQUIRED' ? { signedOut: true } : {}
    }
  }

  const run = (what: string, removing: boolean, work: () => Promise<Done>, refused: (e: ApiError) => Done) => {
    const done = work().catch((e: ApiError): Done | Promise<Done> => e.code === 'ALREADY_ATTRIBUTED' ? already() : e.code === 'AUTH_REQUIRED' ? { signedOut: true }
      : e.code !== 'NOT_FOUND' && goneOf(e, '') ? { to: `${removing ? '후보에서 빼지' : '연결하지'} 못했어요. ${e.message}` } // 본문도 볼 수 없게 됐는지 다시 읽어 확인함
      : refused(e)).finally(() => linking.delete(mailMessageId))
    linking.set(mailMessageId, { what, removing, done })
    void follow(true)
  }
  // 이어 보는 결과는 본문이 늦게 와도 알 수 있게 ReplyItem이 받음
  const follow = async (own?: true) => {
    const doing = linking.get(mailMessageId)
    if (!doing) return
    setSaving(doing.what)
    setRemoving(doing.removing)
    setError(undefined)
    const { to, error, signedOut } = await doing.done
    if (signedOut) return onSignedOut()
    if (!error) return own && onLinked(to)
    setError(error)
    setSaving(undefined)
  }
  useEffect(() => void follow(), [])

  const missing = unpicked(picked, type)
  const link = () => {
    if (saving || missing) return
    run('연결하고 있어요.', false, async () => {
      await api('POST', `/received-messages/${encodeURIComponent(mailMessageId)}/links`, { body: { rfqVendorIds: picked, replyType: type } })
      attributed.set(mailMessageId, picked)
      return { to: picked }
    }, (e) => e.code === 'NOT_FOUND' ? {} /* 다른 담당자가 먼저 연결해 볼 수 없게 됨 */ : { error: unsure(e) ? '연결됐는지 확인하지 못했어요. 다시 눌러도 두 번 연결되지 않아요.' : e.message })
  }

  const path = `/received-messages/${encodeURIComponent(mailMessageId)}/candidate-exclusions`
  const keep = (c: Candidate, text: string) => keepUnsent(empNo, `${path}/${c.rfqVendorId}`, text)
  // 다시 눌러도 결과가 같음
  const exclude = ({ candidate, at }: { candidate: Candidate; at: number }) => {
    if (Date.now() - at < 500) return // 창을 여는 단추를 두 번 눌러 바로 넘어가지 않게 함
    sure.current!.close()
    title.current!.focus() // 저장하는 동안 누른 버튼을 쓸 수 없음. 결과가 나올 제목까지 화면을 옮김
    run('후보에서 빼고 있어요.', true, async () => {
      await api('POST', path, { body: { rfqVendorId: candidate.rfqVendorId, reason: reason.trim() } })
      keep(candidate, '')
      return { to: candidate.rfqVendorId === here ? '이 업체의 회신에서 뺐어요.' : candidates.length > 1 ? '후보에서 뺐어요. 남은 후보를 확인해 주세요.' : '후보에서 뺐어요.' }
    }, (e) => e.code === 'NOT_FOUND' ? { to: '후보에서 빼지 못했어요. 그사이 연결됐거나 담당자가 바뀌었을 수 있어요.' } : { error: unsure(e) ? '후보에서 뺐는지 확인하지 못했어요. 다시 빼도 결과가 같아요.' : e.message })
  }

  const choosing = !!items && !!(candidates.length || found.length)
  const status = (
    <>
      {saving && <p className="muted">{saving}</p>}
      {error && <p className="err">{error}</p>}
    </>
  )
  return (
    <section className="panel-part">
      <h3 className="panel-sec" ref={title} tabIndex={-1}>견적요청에 연결</h3>
      <div role="status" className="panel-state">
        {!items && !failed && <p className="muted">후보의 품목을 불러오고 있어요.</p>}
        {failed && <p className="err">후보의 품목을 불러오지 못했어요.</p>}
        {(removing || !choosing) && status}
      </div>
      {failed && <button type="button" className="btn btn-sec" onClick={() => { title.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button>}
      {!candidates.length && (
        <FindRfq onFound={(next) => setFound((old) => mergeFound(old, next, pickedNow.current))} onGone={onLinked} onSignedOut={onSignedOut} />
      )}
      {choosing && (
        // 되돌릴 수 없어서 버튼으로만 저장함. 칸에서 Enter를 눌러도 보내지 않음
        <form className="link-form" aria-label="견적요청에 연결" onSubmit={(e) => e.preventDefault()}>
          <fieldset disabled={!!saving}>
            <legend>어느 견적요청의 회신인가요? 여러 개를 고를 수 있어요.</legend>
            {candidates.map((c) => (
              <div className="choice" key={c.rfqVendorId}>
                <label>
                  <input className="chk" type="checkbox" checked={picked.includes(c.rfqVendorId)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.rfqVendorId] : picked.filter((x) => x !== c.rfqVendorId))} />
                  <span>{labelOf(items.get(c.rfqId)!)}<span className="muted">{[c.vendorName ?? '업체명 없음', c.rfqVendorId === here && '지금 보는 견적요청', c.clue, c.conflict].filter(Boolean).join(' · ')}</span></span>
                </label>
                <button type="button" className="link" aria-label={`${c.vendorName ?? '업체명 없음'} ${labelOf(items.get(c.rfqId)!)} 후보에서 빼기`} onClick={() => {
                  setAsk({ candidate: c, at: Date.now() })
                  setReason(unsentOf(empNo, `${path}/${c.rfqVendorId}`))
                  sure.current!.showModal()
                }}>후보에서 빼기</button>
              </div>
            ))}
            {found.map((f) => (
              <label className="choice" key={f.rfqVendorId}>
                <input className="chk" type="checkbox" checked={picked.includes(f.rfqVendorId)} onChange={(e) => setPicked(e.target.checked ? [...picked, f.rfqVendorId] : picked.filter((x) => x !== f.rfqVendorId))} />
                <span>{f.vendorName ?? '업체명 없음'}<span className="muted">{labelOf(f.item)}</span></span>
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label htmlFor={id + 'type'}>회신 종류</label>
            <select id={id + 'type'} value={type} disabled={!!saving} onChange={(e) => setType(e.target.value)}>
              <option value="" disabled>골라 주세요</option>
              {Object.entries(TYPES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </div>
          <p id={id + 'why'} className="muted">{(!saving && missing) || '연결하면 되돌릴 수 없어요.'}</p>
          <div role="status">{!removing && status}</div>
          <button type="button" className="btn btn-pri" disabled={!!missing} aria-disabled={!!saving} onClick={link} aria-describedby={id + 'why'}>연결하기</button>
        </form>
      )}
      <dialog ref={sure} aria-labelledby={id + 'ask'} onKeyDown={(e) => e.stopPropagation() /* Esc가 패널까지 닫지 않게 함 */}>
        <h2 id={id + 'ask'}>이 후보를 뺄까요?</h2>
        {ask && items && <p>{ask.candidate.vendorName ?? '업체명 없음'} · {labelOf(items.get(ask.candidate.rfqId)!)}</p>}
        <p>이 견적요청의 회신이 아닐 때만 빼 주세요. 빼면 되돌릴 수 없어요.{candidates.length === 1 && ' 지금 볼 수 있는 마지막 후보예요.'}</p>
        <form onSubmit={(e) => e.preventDefault()}>
          <div className="field">
            <label htmlFor={id + 'reason'}>사유</label>
            <input id={id + 'reason'} value={reason} required autoFocus maxLength={500} autoComplete="off" onChange={(e) => { setReason(e.target.value); keep(ask!.candidate, e.target.value) }} />
          </div>
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="button" className="btn btn-pri" disabled={!reason.trim()} onClick={() => exclude(ask!)}>후보에서 빼기</button>
        </form>
      </dialog>
    </section>
  )
}
