import { Fragment, useEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError } from './api'
import { FixForm } from './FixForm'
import { LateForm } from './LateForm'
import { LatestForm } from './LatestForm'
import type { Aim } from './notifications'
import { isBusy } from './Panel'
import { comparedOf, fixable, gathered, isRead, isReading, rowsOf, standingOf, titleOf, type Quote } from './quote'
import { ReinquiryForm, type Asking } from './ReinquiryForm'
import { dateOf } from './rfq'
import { SourceForm } from './SourceForm'
import { useDownload } from './useDownload'
import { changing } from './useQuoteSave'

type Props = {
  empNo: string
  aim?: Aim // 펼쳐서 바로 보여 줄 견적
  quoteIds: string[]
  others: string[] // 같은 업체가 다른 회신으로 보낸 견적. 여기 견적의 상태가 그 견적에 따라 바뀌어 함께 읽음
  after: boolean // ERP 전송이 끝난 뒤에 온 회신
  late: boolean // 기한이 지나서 온 회신이라 견적을 비교에 넣을지 담당자가 정함
  label: string // 어느 회신의 견적인지
  readOnly: boolean
  closed: boolean // 끝난 업무의 견적은 읽는 중이어도 더 확인하지 않음
  asking?: Asking // 가장 늦게 받은 견적에서만 업체에 다시 물음
  changes: number // 대화에서 견적이 바뀌었을 수 있을 때마다 늘어남
  onFixed: () => void // 한 견적을 고치면 다른 견적과 업체의 상태도 바뀔 수 있음
  onGone: (text: string) => void // 회신도 볼 수 없게 됐을 수 있음. 부른 쪽이 목록을 다시 읽어 이 내용을 치움
  onSignedOut: () => void
}

const REREAD = 5000

// 회신에 든 견적(U-070). 상태가 바뀔 수 있어 펼칠 때마다 읽음
export function QuoteView({ empNo, aim, quoteIds, others, late, after, label, readOnly, closed, asking, changes, onFixed, onGone, onSignedOut }: Props) {
  const [open, setOpen] = useState(false)
  const [quotes, setQuotes] = useState<Quote[]>()
  const [unsettled, setUnsettled] = useState(false)
  const [failed, setFailed] = useState<'all' | 'some'>() // 일부만 읽지 못했으면 읽은 견적은 보여 줌
  const [tries, setTries] = useState(0)
  const toggle = useRef<HTMLButtonElement>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const spot = useRef<HTMLDivElement>(null)
  const landed = useRef<Aim>(undefined) // 다시 읽을 때는 보던 자리를 옮기지 않음
  const waiting = (q: Quote) => !closed && isReading(q)
  const ids = [...quoteIds, '', ...others].join()

  useEffect(() => {
    if (!open) return
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const read = (again?: true) => {
      void Promise.allSettled([...quoteIds, ...others].map((id) => api<Quote>('GET', `/quotes/${encodeURIComponent(id)}`, { signal: stop.signal }))).then((all) => {
        if (stop.signal.aborted) return
        const errors = all.map((r) => r.status === 'rejected' ? r.reason as ApiError : undefined)
        if (errors.some((e) => e?.code === 'AUTH_REQUIRED')) return onSignedOut()
        const gone = errors.slice(0, quoteIds.length).map((e) => e && goneOf(e, '이 견적을')).find(Boolean)
        if (gone) return onGone(gone.text)
        const got = all.flatMap((r) => r.status === 'fulfilled' ? r.value : [])
        const missed = errors.some((e) => e && !goneOf(e, ''))
        if (missed && again) timer = setTimeout(read, REREAD, true) // 보던 내용을 두고 다음에 다시 확인함
        if (!got.some((q) => quoteIds.includes(q.quoteId))) return again ? undefined : setFailed('all')
        setUnsettled((now) => got.some((q) => q.status === 'VERSION_CONFIRM_WAIT') || (missed && now))
        setQuotes((now) => gathered(quoteIds, got, now))
        if (!missed && document.activeElement === retry.current) toggle.current!.focus({ preventScroll: true }) // 저절로 읽혀 버튼이 사라짐
        setFailed((now) => missed && (now || !again) ? 'some' : undefined)
        if (!(missed && again) && got.some(waiting)) timer = setTimeout(read, REREAD, true)
      })
    }
    void Promise.all(changing.values()).then(() => { if (!stop.signal.aborted) read() })
    return () => { stop.abort(); clearTimeout(timer) }
  }, [open, tries, changes, closed, ids])

  useEffect(() => { if (aim) setOpen(true) }, [aim])
  useEffect(() => {
    if (!spot.current || landed.current === aim) return
    landed.current = aim
    const at = document.activeElement
    if (at?.closest('.panel') && !at.matches('.panel, .panel-sum')) return // 기다리는 사이 패널에서 다른 일을 시작함
    spot.current.scrollIntoView()
    if (!isBusy()) spot.current.focus({ preventScroll: true })
  }, [quotes, aim])

  const text = open ? '견적 내용 접기' : '견적 내용 보기'
  return (
    <>
      <p><button type="button" className="link" ref={toggle} aria-expanded={open} aria-label={`${label} ${text}`} onClick={() => { setQuotes(undefined); setFailed(undefined); setOpen(!open) }}>{text}</button></p>
      <div role="status">
        {open && !quotes && !failed && <p className="muted">견적을 불러오고 있어요.</p>}
        {open && failed && <p className="err">{failed === 'some' ? '이 업체의 견적 일부를 불러오지 못했어요.' : quotes ? '최신 견적 내용을 불러오지 못했어요.' : '견적을 불러오지 못했어요.'}</p>}
        {open && quotes && <span className="sr">{quotes.some(waiting) ? '견적 내용을 확인하고 있어요.' : '견적을 불러왔어요.'}</span>}
      </div>
      {open && failed && <p><button type="button" className="link" ref={retry} onClick={() => { toggle.current!.focus({ preventScroll: true }); setFailed(undefined); setTries((n) => n + 1) }}>다시 확인</button></p>}
      {open && quotes?.map((q, i) => {
        const file = q.sourceCandidates.find((c) => c.rawDocId === q.sourceDocId)?.name
        return (
          <div className="doc" key={q.quoteId} {...(q.quoteId === aim?.quoteId && { ref: spot, tabIndex: -1 })}>
            <p><b>{titleOf(q)}</b></p>
            <p>{standingOf(q)}</p>
            {q.conversionFailure && <p>{q.conversionFailure.message}</p>}
            {waiting(q) && <p className="muted">몇 분 넘게 걸릴 수 있어요. 다 읽으면 여기에 나와요. 패널을 닫아도 계속 읽어요.</p>}
            {file && <SourceFile quote={q} name={file} onGone={() => setTries((n) => n + 1)} onSignedOut={onSignedOut} />}
            {(isRead(q) || fixable(q)) && <dl className="kv">{rowsOf(q, dateOf(new Date())).map((r) => <Fragment key={r.label}><dt>{r.label}</dt><dd>{r.value}{r.notes.map((n, i) => <small key={i}>{n}</small>)}</dd></Fragment>)}</dl>}
            {!readOnly && late && <LateForm empNo={empNo} quote={q} after={after} closed={closed} onChanged={onFixed} onGone={onGone} onSignedOut={onSignedOut} />}
            {!readOnly && <LatestForm empNo={empNo} quote={q} unsettled={unsettled && (!late || comparedOf(q))} closed={closed} onChanged={onFixed} onGone={onGone} onSignedOut={onSignedOut} />}
            {!readOnly && <SourceForm empNo={empNo} quote={q} closed={closed} onChanged={onFixed} onGone={onGone} onSignedOut={onSignedOut} />}
            {!readOnly && <FixForm empNo={empNo} quote={q} closed={closed} onChanged={onFixed} onGone={onGone} onSignedOut={onSignedOut} />}
            {!readOnly && !closed && i === 0 && quotes.length === quoteIds.length && asking && <ReinquiryForm quote={q} asking={asking} />}
          </div>
        )
      })}
    </>
  )
}

// 견적을 읽은 원본과 변환본(U-071)
function SourceFile({ quote, name, onGone, onSignedOut }: { quote: Quote; name: string; onGone: () => void; onSignedOut: () => void }) {
  const file = useDownload(onSignedOut, onGone)
  const formats = [['pdf', '원본 내려받기'], ...(quote.convertStatus === 'CONVERTED' ? [['md', '변환본 내려받기']] : [])]
  return (
    <>
      <p>{name}{formats.map(([format, text]) => <span key={format}> <button type="button" className="link" aria-label={`${titleOf(quote)} ${text}`} aria-disabled={file.busy} onClick={() => void file.take(`/quotes/${encodeURIComponent(quote.quoteId)}/source?format=${format}`, name)}>{text}</button></span>)}</p>
      {file.status}
    </>
  )
}
