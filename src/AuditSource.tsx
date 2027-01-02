import { useEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { readDraft, type MailSource, type Source } from './audit'
import type { Mail } from './mail'
import type { ReceivedMail } from './reply'
import { Files } from './ReplyPanel'
import { useDownload } from './useDownload'

type Props<S> = { source: S; label: string; onGone: () => void /* 기록도 볼 수 없게 됐을 수 있음 */; onSignedOut: () => void }

// 업무 기록이 가리키는 원본. 열 때마다 권한을 다시 확인하도록 누를 때 읽음
export const AuditSource = ({ source, ...rest }: Props<Source>) => 'quoteId' in source ? <QuoteFile source={source} {...rest} /> : <MailText source={source} {...rest} />

// U-071
function QuoteFile({ source, label, onGone, onSignedOut }: Props<{ quoteId: string }>) {
  const file = useDownload(onSignedOut, onGone)
  const text = '견적서 원본 내려받기'
  return (
    <>
      <p><button type="button" className="link" aria-label={`${label} ${text}`} aria-disabled={file.busy} onClick={() => void file.take(`/quotes/${encodeURIComponent(source.quoteId)}/source?format=pdf`, '견적서')}>{text}</button></p>
      {file.status}
    </>
  )
}

function MailText({ source, label, onGone, onSignedOut }: Props<MailSource>) {
  const [open, setOpen] = useState(false)
  const [mail, setMail] = useState<Mail | ReceivedMail>()
  const [failed, setFailed] = useState<{ gone?: Pick<Gone, 'text' | 'again'> }>()
  const [tries, setTries] = useState(0)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const stop = new AbortController()
    setMail(undefined)
    setFailed(undefined)
    const read: Promise<Mail | ReceivedMail> = 'mailMessageId' in source ? api<ReceivedMail>('GET', `/received-messages/${encodeURIComponent(source.mailMessageId)}`, { signal: stop.signal }) : readDraft(source, stop.signal)
    read.then(setMail, (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e, '이 메일을')
      setFailed({ gone })
      if (gone) onGone()
    })
    return () => stop.abort()
  }, [open, tries])

  const text = open ? '메일 접기' : '메일 보기'
  const sent = mail && 'to' in mail ? mail : undefined
  return (
    <>
      <p><button type="button" className="link" ref={toggle} aria-label={`${label} ${text}`} aria-expanded={open} onClick={() => setOpen(!open)}>{text}</button></p>
      <div role="status">
        {open && !mail && !failed && <p className="muted">메일을 불러오고 있어요.</p>}
        {open && failed && <p className="err">{failed.gone?.text ?? '메일을 불러오지 못했어요.'}</p>}
      </div>
      {open && failed && (!failed.gone || failed.gone.again) && <p><button type="button" className="link" onClick={() => { toggle.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button></p>}
      {open && mail && (
        <>
          <div className="doc">
            <p><b>{mail.subject || '제목 없음'}</b></p>
            <p className="muted">{sent ? `받는 사람 ${sent.to.join(', ') || '없음'} · ${sent.versionNo}번째 버전${sent.attachments.length ? ` · 첨부 ${sent.attachments.length}개` : ''}` : `보낸 사람 ${(mail as ReceivedMail).sender || '확인 안 됨'}`}</p>
            <p>{(sent ? sent.body : (mail as ReceivedMail).bodyText)?.trim() || '본문에 쓴 글이 없어요.'}</p>
          </div>
          {'mailMessageId' in source && !sent && <Files mailMessageId={source.mailMessageId} attachments={(mail as ReceivedMail).attachments} onGone={(text) => { toggle.current!.focus({ preventScroll: true }); setMail(undefined); setFailed({ gone: { text } }); onGone() }} onSignedOut={onSignedOut} />}
        </>
      )}
    </>
  )
}
