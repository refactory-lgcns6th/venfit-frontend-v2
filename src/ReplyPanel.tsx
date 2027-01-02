import { useEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { Panel } from './Panel'
import { newestFirst, notesOf, receivedOf, typeOf, type ReceivedMail, type Reply } from './reply'
import { QuoteView } from './QuoteView'
import { useDownload } from './useDownload'

type Props = {
  rfqId: string
  rfqVendorId: string
  name: string
  needsReply: boolean // 업체의 질문에 담당자가 아직 답하지 않음
  unsure: boolean // 아직 확인하지 못한 회신이 있을 수 있음
  readOnly: boolean
  changes: number // 대화에서 회신이 바뀌었을 수 있을 때마다 늘어남
  onAnswered: () => void
  onGone: () => void // 표도 볼 수 없게 됐거나 다시 보이게 됐을 수 있음
  onClose: () => void
  onSignedOut: () => void
}

// 답변했다고 표시하는 중이거나 방금 표시한 업체. 패널이나 카드를 새로 열어도 결과를 이어 봄. 실패하면 오류를 줌
// shortcut: 표시한 뒤 10초 동안 시작했거나 끝난 조회에서는 새 질문도 답한 것으로 보임, 질문에 번호가 생기면 번호로 비교함
export const marks = new Map<string, Promise<ApiError | undefined>>()

// U-059
export function ReplyPanel({ rfqId, rfqVendorId, name, needsReply, unsure, readOnly, changes, onAnswered, onGone, onClose, onSignedOut }: Props) {
  const [replies, setReplies] = useState<Reply[]>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const [answer, setAnswer] = useState<{ saving?: true; done?: true; error?: string }>({})
  const top = useRef<HTMLDivElement>(null)
  const again = useRef<HTMLButtonElement>(null)
  const veiled = useRef(false) // 표도 가리게 했음. 다시 보이면 표도 다시 읽음

  useEffect(() => {
    const stop = new AbortController()
    if (document.activeElement === again.current) top.current!.focus({ preventScroll: true }) // 다시 조회하는 동안 버튼이 사라짐
    setState('loading')
    api<Reply[]>('GET', `/rfqs/${encodeURIComponent(rfqId)}/replies?${new URLSearchParams({ rfqVendorId })}`, { signal: stop.signal }).then(
      (list) => {
        setReplies(newestFirst(list))
        setGone(undefined)
        setState('done')
        if (veiled.current) onGone()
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
        onGone()
      },
    )
    return () => stop.abort()
  }, [rfqId, rfqVendorId, changes, tries])

  const reread = () => {
    if (top.current?.parentElement!.contains(document.activeElement)) top.current.focus({ preventScroll: true }) // 누른 버튼이 사라짐. 그사이 채팅을 쓰고 있으면 그대로 둠
    setTries((n) => n + 1)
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
  useEffect(() => void follow(), [])

  return (
    <Panel title="업체 회신" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{name}</b>{!!replies?.length && <span>받은 회신 {replies.length}건</span>}</div>
      <div role="status" className="panel-state">
        {state === 'loading' && !replies && <p className="muted">회신을 불러오고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (replies ? '최신 회신을 불러오지 못했어요.' : '회신을 불러오지 못했어요.')}</p>}
        {!gone && needsReply && <p>답변이 필요한 질문이 있어요. 답변은 메일에서 직접 보내 주세요.</p>}
        {!gone && !needsReply && answer.done && <p>답변한 것으로 표시했어요.</p>}
        {answer.saving && <p className="muted">저장하고 있어요.</p>}
        {!gone && needsReply && answer.error && <p className="err">{answer.error}</p>}
        {replies && unsure && <p>아직 확인하지 못한 회신이 있을 수 있어요. 확인할 때까지 미회신으로 처리하지 않고 독촉 메일도 보내지 않아요.</p>}
        {replies?.length === 0 && !unsure && state !== 'failed' && <p className="muted">아직 받은 회신이 없어요.</p>}
      </div>
      {needsReply && !readOnly && replies && <button type="button" className="btn btn-sec" disabled={answer.saving} onClick={complete}>답변했어요</button>}
      {state === 'failed' && (!gone || gone.again) && <button type="button" className="btn btn-sec" ref={again} onClick={reread}>다시 확인</button>}
      {!!replies?.length && <ul className="evs">{replies.map((r) => <ReplyItem key={r.mailMessageId} reply={r} closed={readOnly} changes={changes} onGone={reread} onSignedOut={onSignedOut} />)}</ul>}
    </Panel>
  )
}

// 본문은 펼칠 때 불러옴(U-060)
function ReplyItem({ reply, closed, changes, onGone, onSignedOut }: { reply: Reply; closed: boolean; changes: number; onGone: () => void; onSignedOut: () => void }) {
  const [open, setOpen] = useState(false)
  const [mail, setMail] = useState<ReceivedMail>()
  const [failed, setFailed] = useState<{ gone?: Gone }>()
  const [tries, setTries] = useState(0)
  const toggle = useRef<HTMLButtonElement>(null)
  const file = useDownload(onSignedOut, () => { setTries((n) => n + 1); onGone() })
  const type = typeOf(reply)
  const when = receivedOf(reply.receivedAt)
  const label = open ? '본문 접기' : '본문 보기'

  useEffect(() => {
    if (!open) return
    const stop = new AbortController()
    setMail(undefined) // 열 때마다 볼 수 있는지 다시 확인함
    setFailed(undefined)
    api<ReceivedMail>('GET', `/received-messages/${encodeURIComponent(reply.mailMessageId)}`, { signal: stop.signal }).then(setMail, (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e, '이 회신을')
      setFailed({ gone })
      if (gone) onGone() // 목록에서도 빠졌을 수 있음
    })
    return () => stop.abort()
  }, [open, tries])

  return (
    <li className="ev">
      <div className="ev-top">{type}<span className="ev-side">{when}</span></div>
      {notesOf(reply).map((n) => <p className="muted" key={n}>{n}</p>)}
      {/* U-061 */}
      {reply.attachments.map((a, i) => (
        <p key={i}>{a.name} {a.allowed
          ? <button type="button" className="link" aria-label={`${a.name} 내려받기`} aria-disabled={file.busy} onClick={() => void file.take(`/received-messages/${encodeURIComponent(reply.mailMessageId)}/attachments/${i}`, a.name)}>내려받기</button>
          : <span className="muted">{a.blockedReason ?? '아직 열 수 없어요.'}</span>}</p>
      ))}
      {file.status}
      {!!reply.quoteIds.length && <QuoteView quoteIds={reply.quoteIds} label={`${when} ${type}`} closed={closed} changes={changes} onGone={onGone} onSignedOut={onSignedOut} />}
      <p><button type="button" className="link" ref={toggle} aria-expanded={open} aria-label={`${when} ${type} ${label}`} onClick={() => setOpen(!open)}>{label}</button></p>
      <div role="status">
        {open && !mail && !failed && <p className="muted">본문을 불러오고 있어요.</p>}
        {open && failed && <p className="err">{failed.gone?.text ?? '본문을 불러오지 못했어요.'}</p>}
      </div>
      {open && failed && (!failed.gone || failed.gone.again) && <p><button type="button" className="link" onClick={() => { toggle.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button></p>}
      {open && mail && (
        <div className="doc">
          <p><b>{mail.subject || '제목 없음'}</b></p>
          <p className="muted">보낸 사람 {mail.sender || '확인 안 됨'}</p>
          <p>{mail.bodyText?.trim() || '본문에 쓴 글이 없어요.'}</p>
        </div>
      )}
    </li>
  )
}
