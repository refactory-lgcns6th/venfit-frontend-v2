import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { api, apiPage, goneOf, type ApiError, type Gone } from './api'
import { Card } from './Card'
import { barsOf, cellsOf, summaryOf, type Comparison } from './compare'
import { amount, specsOf, whenOf } from './format'
import { vendorsOf, type Sync } from './nego'
import { NegotiationCard, type Mailing } from './NegotiationCard'
import { day, type Quote } from './quote'
import { QuotePanel } from './QuotePanel'
import { ReviewCard } from './ReviewCard'
import { dateOf, type Rfq } from './rfq'
import { missed, missedOf, running } from './select'
import { useDownload } from './useDownload'

type Props = {
  empNo: string
  lineId: string
  rfq?: Rfq | null
  sync: Sync // rfq를 읽은 상태
  frozen: boolean // 새로 계산할 수 없는 업무
  held: boolean // 보류 중
  isHeld: () => Promise<boolean> // 보류 중인지 새로 읽음
  mailing: Mailing
  reason: string // 최종 검토를 먼저 진행하는 이유
  onReason: (text: string) => void
  panel?: string
  onPanel: (key?: string) => void
  onStay: () => void
  onGone: () => void // 위의 표도 다시 읽어야 함
  onSignedOut: () => void
}

const FROZEN: Record<string, string> = { ALREADY_SELECTED: '업체를 이미 선정해', LINE_CLOSED: '끝난 업무라' }

// U-072. 견적과 가정 발주일이 그대로면 서버가 새로 만들지 않고 앞서 만든 비교표를 돌려줌
export function CompareCard({ empNo, lineId, rfq, sync, frozen, held, isHeld, mailing, reason, onReason, panel, onPanel, onStay, onGone, onSignedOut }: Props) {
  const [found, setFound] = useState<Comparison | null>() // null이면 만든 비교표가 없음
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [error, setError] = useState<string>()
  const [gone, setGone] = useState<Gone>()
  const [locked, setLocked] = useState(frozen ? '새로 계산할 수 없는 업무라' : undefined)
  const [typed, setTyped] = useState<string>() // 없으면 비교표의 가정 발주일을 보여 줌
  const [asked, setAsked] = useState<{ date?: string }>({}) // 처음에는 서버가 오늘로 계산함
  const [quotes, setQuotes] = useState<Record<string, Quote | null>>() // 비교한 견적(U-070). null이면 불러오지 못함
  const [said, setSaid] = useState<string>() // 비교표를 다시 계산한 까닭
  const [sending, setSending] = useState(running.has(lineId)) // 업체를 선정하는 중
  const [selected, setSelected] = useState<string>() // 방금 선정한 결과
  const file = useDownload(onSignedOut) // 다른 업체의 패널로 바꿔도 앞서 누른 결과를 알림
  const box = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement>(null)
  const id = useId()
  const path = `/purchase-request-lines/${encodeURIComponent(lineId)}/comparisons`

  const lock = (code: string) => {
    setLocked(FROZEN[code])
    setSaid(undefined) // 앞서 알린 까닭이 맞지 않게 됨
    if (code === 'LINE_CLOSED') onGone() // 위의 표도 끝난 업무로 바꿈
  }
  useEffect(() => { box.current!.focus() }, [])
  useEffect(() => { // 열어 둔 사이에 바뀔 수 있음
    if (!frozen || locked) return
    if (box.current!.querySelector('form')?.contains(document.activeElement)) box.current!.focus({ preventScroll: true }) // 쓰던 발주일 칸이 사라짐
    setLocked('새로 계산할 수 없는 업무라')
  }, [frozen])
  // 표가 나오면 카드 머리부터 보이게 함. 처음에는 카드가 짧아 맨 아래를 따라가고 있음
  const placed = useRef(false)
  useLayoutEffect(() => {
    if (state === 'loading' || placed.current) return
    placed.current = true
    if (!box.current!.contains(document.activeElement)) return // 기다리는 동안 다른 일을 시작함
    onStay()
    box.current!.scrollIntoView({ block: 'start' })
  }, [state])
  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    const last = async () => {
      const { items } = await apiPage<{ quoteComparisonId: string }>(`${path}?latest=true`, { signal })
      return items[0] ? api<Comparison>('GET', `/comparisons/${encodeURIComponent(items[0].quoteComparisonId)}`, { signal }) : null
    }
    const load = () => locked ? last() : api<Comparison>('POST', path, { body: { assumedOrderDate: asked.date }, signal }).catch((e: ApiError) => {
      if (signal.aborted || !FROZEN[e.code]) throw e
      lock(e.code)
      return last()
    })
    const sent = running.get(lineId) // 앞서 연 카드에서 업체를 선정하는 중이면 끝난 뒤에 읽음
    setState('loading')
    setError(undefined)
    setSending(!!sent)
    void Promise.resolve(sent).then(() => {
      const e = missed.get(lineId)
      if (!signal.aborted) {
        setSending(false)
        missed.delete(lineId)
        if (e) setSaid(missedOf(e))
      }
      return load()
    }).then(
      (data) => {
        if (signal.aborted) return
        setFound(data)
        setTyped((t) => t === asked.date ? undefined : t) // 계산하는 동안 새로 고른 날짜는 남김
        setGone(undefined)
        setState('done')
        if (!locked) onGone() // 비교표를 만들면 진행 단계가 바뀜
      },
      (e: ApiError) => {
        if (signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        setState('failed')
        if (e.code === 'NO_VALID_QUOTE') {
          setFound(undefined)
          setGone(undefined)
          return setError('아직 받은 견적이 없어 비교할 수 없어요.')
        }
        const gone = goneOf(e, '이 비교표를')
        setGone(gone)
        setError(gone?.text ?? (e.code === 'VALIDATION_FAILED' ? e.message : '비교표를 불러오지 못했어요.'))
        if (!gone) return
        setFound(undefined)
        onGone()
      },
    )
    return () => stop.abort()
  }, [path, asked]) // locked가 바뀐 것만으로 다시 읽지 않음

  // 새 견적을 읽는 동안에도 앞 견적을 남김. 지우면 패널의 누른 버튼이 사라져 초점을 잃음
  useEffect(() => {
    if (!found) return
    const stop = new AbortController()
    const { signal } = stop
    void Promise.all([...new Set(found.rows.flatMap((r) => r.quoteId ?? []))].map((id) =>
      api<Quote>('GET', `/quotes/${encodeURIComponent(id)}`, { signal }).catch((e: ApiError) => {
        if (!signal.aborted && e.code === 'AUTH_REQUIRED') onSignedOut()
        return null
      }).then((q) => [id, q] as const))).then((all) => { if (!signal.aborted) setQuotes(Object.fromEntries(all)) })
    return () => stop.abort()
  }, [found])

  // 누른 버튼이 사라지거나 잠길 때 카드로 초점을 옮김. 그사이 입력창이나 위의 추천 카드를 쓰고 있으면 그대로 둠
  const hold = (why?: string) => {
    const now = document.activeElement!
    if (!box.current!.closest('.cards')!.contains(now) || box.current!.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_PRECEDING) return
    onStay()
    box.current!.focus({ preventScroll: true })
    if (why) box.current!.scrollIntoView({ block: 'start' }) // 아래 카드에서 눌렀어도 까닭이 보이게 함
  }
  const again = (date?: string, why?: string) => {
    hold(why)
    setSaid(why)
    setAsked({ date })
  }
  const keyOf = (rfqVendorId: string) => `quote-${rfqVendorId}`
  const shown = found?.rows.find((r) => r.quoteId && keyOf(r.rfqVendorId) === panel)
  useEffect(() => { if (panel?.startsWith('quote-') && !shown) onPanel() }, [panel, shown]) // 표에서 빠진 견적의 패널을 남기지 않음
  const bars = found ? barsOf(found.rows) : []
  const specs = specsOf(found?.item.specs)
  const today = dateOf(new Date())
  return (
    <>
    <Card title="견적 비교" meta={found && `요청 수량 ${amount(found.basisQty, found.basisUom)} 기준`} box={box} linked={!!shown}>
      <div className="card-body">
        <div role="status">
          {state === 'loading' && <p className="muted">{sending ? '업체를 선정하고 있어요.' : '견적을 비교하고 있어요.'}</p>}
          {error && <p className="err">{error}</p>}
          {said && <p>{said}</p>}
          {state === 'done' && found && <p>{summaryOf(found.rows)}</p>}
          {state === 'done' && locked && <p>{locked} {found ? '마지막으로 만든 비교표를 보여 드려요.' : '비교표를 새로 만들 수 없어요. 만들어 둔 비교표도 없어요.'}</p>}
        </div>
        {bars.length > 0 && (
          <div className="lanes" aria-hidden="true" /* 같은 값이 아래 표에 있음 */>
            {bars.map((b) => (
              <div key={b.id} className="lane">
                <span className="lane-name">{b.name}</span>
                <div className="lane-track">
                  <i className={`lane-bar${b.best ? ' best' : ''}`} style={{ width: `${b.width}%` }} />
                  <span className="lane-end" style={{ left: `${b.width}%` }}>{b.text}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {found && (
        <>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>업체</th><th className="r">최종 금액</th><th>예상 입고일</th><th>조건</th><th><span className="sr">원본</span></th></tr></thead>
              <tbody>
                {found.rows.map((r) => {
                  const c = cellsOf(r, found.basisUom, today)
                  const name = r.vendorName ?? '업체명 없음'
                  return (
                    <tr key={r.rfqVendorId /* 다시 계산해도 패널을 닫을 때 돌아갈 버튼이 남음 */} className={r.quoteId ? `click${r === shown ? ' on' : ''}` : undefined} onClick={r.quoteId ? (e) => { opener.current = e.currentTarget.querySelector('.link'); onPanel(keyOf(r.rfqVendorId)) } : undefined}>
                      <th scope="row" className="vname"><b>{name}</b><span>{c.standing}</span></th>
                      <td className="r">{c.amount}{c.unitPrice && <span className="sub">{c.unitPrice}</span>}</td>
                      <td>{c.arrival}{c.meets && <span className="sub">{c.meets}</span>}{c.basis && <span className="sub">{c.basis}</span>}</td>
                      <td className="why">{c.terms.length ? c.terms.map((t) => <div key={t}>{t}</div>) : '-'}</td>
                      <td>{r.quoteId && <button type="button" className="link" aria-pressed={r === shown} aria-label={`${name} 견적 원본 보기`}>원본</button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="card-note">
            <p>{found.item.itemName ?? '품목명 없음'}{found.item.erpItemCode && ` (${found.item.erpItemCode})`}{specs && ` · ${specs}`}</p>
            <p>희망 입고일 {found.requestedDeliveryDate ? day(found.requestedDeliveryDate) : '정하지 않음'} · 가정 발주일 {day(found.assumedOrderDate)}</p>
            <p>업체가 제시한 최종 금액만 비교하고 단가는 참고로 보여 드려요.{found.rows.some((r) => r.arrivalBasis?.kind === 'BUSINESS_DAYS' && r.expectedArrivalDate) && ` 영업일 계산에 쓴 달력: ${found.calendarKey}`}</p>
            {quotes && Object.values(quotes).includes(null) && <p>일부 견적은 금액의 원문 위치와 담당자가 확인한 근거를 불러오지 못했어요.</p>}
            <p>{whenOf(found.createdAt)}에 만든 비교표</p>
            {!shown && file.status}
          </div>
          {!locked && (
            <form className="card-form" aria-label="가정 발주일 바꾸기" onSubmit={(e) => { e.preventDefault(); again(typed ?? found.assumedOrderDate) }}>
              <div className="field">
                <label htmlFor={id + 'date'}>가정 발주일</label>
                <input id={id + 'date'} type="date" required max="9999-12-31" value={typed ?? found.assumedOrderDate} onChange={(e) => setTyped(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-sec" disabled={state === 'loading' || sending}>다시 계산</button>
            </form>
          )}
        </>
      )}
      {state === 'failed' && (!gone || gone.again) && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={sending} onClick={() => again(asked.date, said)}>다시 확인</button></div>}
      {found && shown && <QuotePanel key={shown.rfqVendorId} row={shown} uom={found.basisUom} today={today} quote={quotes?.[shown.quoteId!]} file={file} onClose={() => { onPanel(); opener.current?.focus({ preventScroll: true }) }} />}
    </Card>
    {found && <NegotiationCard empNo={empNo} lineId={lineId} comparisonId={found.quoteComparisonId} ready={found.rows.filter((r) => r.inclusion === 'INCLUDED').map((r) => r.rfqVendorId)} rfq={rfq} sync={sync} locked={!!locked} waiting={state === 'loading' || sending} held={held} isHeld={isHeld} mailing={mailing} panel={panel} onPanel={onPanel} onStay={onStay} onChanged={onGone} onRefused={(code) => {
      if (!FROZEN[code]) return
      hold()
      lock(code)
    }} onSignedOut={onSignedOut} />}
    {found && (
      <ReviewCard key={locked ? found.quoteComparisonId : 'open'} lineId={lineId} comparisonId={found.quoteComparisonId} locked={!!locked} held={held} selected={selected} ready={found.rows.some((r) => r.inclusion === 'INCLUDED')} missing={found.rows.some((r) => !r.quoteId)} talking={vendorsOf(rfq).filter((v) => v.negotiating).map((v) => v.rfqVendorId).join()} waiting={state === 'loading'} why={said} reason={reason} onReason={onReason} onStay={onStay} onGone={onGone} onRefused={(code, why) => {
        if (FROZEN[code]) {
          hold()
          lock(code) // 조건이 같으면 서버가 비교표는 그대로 돌려주므로 다시 요청하지 않음
        } else if (code === 'REVIEW_VERSION_STALE') again(found.assumedOrderDate, why ?? '그사이 견적이 바뀌었어요. 비교표에서 바뀐 견적을 확인해 주세요.')
        else if (code === 'NOT_FOUND') again(found.assumedOrderDate, why)
        else return false
        return true
      }} onSending={(now) => { setSending(now); if (now) setSaid(undefined) /* 앞서 선정하지 못한 까닭이 남지 않게 함 */ }} onSelected={(text) => {
        onGone() // 위의 표와 진행 상태도 바뀜
        if (!box.current) return // 그사이 카드가 사라짐
        lock('ALREADY_SELECTED')
        setSelected(text)
      }} onSignedOut={onSignedOut} />
    )}
    </>
  )
}
