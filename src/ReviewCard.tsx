import { useEffect, useId, useRef, useState } from 'react'
import { api, apiPage, type ApiError } from './api'
import { Card } from './Card'
import { whenOf } from './format'
import { NOT_SELECTED } from './select'
import { SelectCard } from './SelectCard'
import { TransferCard } from './TransferCard'
import { rankedOf, rankingOf, refusedOf, unrankedOf, type Review } from './review'

type Props = {
  lineId: string
  comparisonId: string
  locked: boolean
  held: boolean // 보류 중
  selected?: string // 방금 업체를 선정한 결과
  ready: boolean // 유효한 견적이 있음
  missing: boolean // 견적을 받지 못한 업체가 있음
  talking: string // 협상 중인 업체. 협상을 시작하면 서버가 앞 검토판을 쓰지 않음
  waiting: boolean // 비교표를 다시 계산하는 중
  why?: string // 비교표를 다시 계산한 까닭. 위로 올라가지 않아도 보이게 여기에도 둠
  reason: string // 비교표가 바뀌어도 쓰던 이유를 잃지 않게 밖에 둠
  onReason: (text: string) => void
  onStay: () => void
  onGone: () => void // 위의 표도 다시 읽어야 함
  onRefused: (code: string, why?: string) => boolean // 비교표도 바뀌어야 하면 true. why는 비교표에 보여 줄 까닭
  onSending: (sending: boolean) => void
  onSelected: (text: string) => void
  onSignedOut: () => void
}

// U-090. 비교표와 조건이 그대로면 서버가 새로 만들지 않고 앞서 만든 검토판을 돌려줌.
// 검토판만 봐서는 어느 비교표로 만든 것인지 알 수 없어, 새로 만들 수 있을 때는 저장된 것을 먼저 보여 주지 않음
export function ReviewCard({ lineId, comparisonId, locked, held, selected, ready, missing, talking, waiting, why, reason, onReason, onStay, onGone, onRefused, onSending, onSelected, onSignedOut }: Props) {
  const [review, setReview] = useState<Review | null>() // null이면 만든 검토판이 없음
  const [busy, setBusy] = useState(locked)
  const [asks, setAsks] = useState(false) // 회신 기한 전이라 사유가 필요함
  const [error, setError] = useState<string>()
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLElement>(null)
  const making = useRef<AbortController>(undefined)
  const id = useId()
  const path = `/purchase-request-lines/${encodeURIComponent(lineId)}/final-reviews`

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    if (!locked) {
      // 이미 선정했으면 바로 결과를 보여 줌. 읽지 못해도 순위를 요청하면 알 수 있음
      apiPage<{ status: string }>(`${path}?latest=true`, { signal }).then(({ items }) => { if (!signal.aborted && items[0]?.status === 'CONFIRMED') onRefused('ALREADY_SELECTED') }, () => {})
      return () => stop.abort()
    }
    setBusy(true)
    setError(undefined)
    apiPage<{ quoteComparisonId: string }>(`${path}?latest=true`, { signal })
      .then(({ items }) => items[0] ? api<Review>('GET', `/final-reviews/${encodeURIComponent(items[0].quoteComparisonId)}`, { signal }) : null)
      .then((data) => { setReview(data); setBusy(false) }, (e: ApiError) => {
        if (signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        setError('최종 검토판을 불러오지 못했어요.')
        setBusy(false)
      })
    return () => stop.abort()
  }, [path, locked, tries])

  useEffect(() => {
    if (!selected || document.activeElement !== document.body) return // 선정을 기다리는 동안 입력창을 쓰고 있음
    onStay()
    box.current!.focus() // 선정하면 이 카드가 새로 나옴
  }, [])
  useEffect(() => { // 비교표가 바뀌면 앞 순위만 지움. 카드를 새로 그리면 쓰던 이유가 끊김
    if (locked) return // 선정이 끝났으면 협상이 끝난 것을 늦게 알아도 결과는 그대로임
    setReview(undefined)
    setError(undefined)
    if (!missing || !ready) setAsks(false) // 견적이 다 들어왔으면 이유가 필요 없고, 유효한 견적이 없으면 쓸 칸이 없음
  }, [comparisonId, talking])

  useEffect(() => () => making.current?.abort(), [waiting, talking]) // 비교표를 다시 계산하거나 협상을 시작하거나 카드가 사라지면 앞선 요청의 결과를 쓰지 않음

  const make = async () => {
    const { signal } = (making.current = new AbortController())
    onStay()
    box.current!.focus({ preventScroll: true }) // 만드는 동안 누른 버튼을 쓸 수 없음
    setBusy(true)
    setError(undefined)
    try {
      setReview(await api<Review>('POST', path, { body: { basisQuoteComparisonId: comparisonId, ...(asks && { earlyDecision: { reason: reason.trim() } }) }, idempotencyKey: crypto.randomUUID(), signal }))
      setBusy(false)
    } catch (e) {
      const { code, message } = e as ApiError
      setBusy(false)
      if (signal.aborted) return
      if (code === 'AUTH_REQUIRED') return onSignedOut()
      if (onRefused(code)) return
      if (code === 'REASON_REQUIRED' && !asks) setAsks(true)
      else setError(refusedOf({ code, message }))
    }
  }

  const ranked = review ? rankedOf(review.rows) : []
  const unranked = review ? unrankedOf(review.rows) : []
  const picked = review?.selection
  const notes = review ? [
    unranked.length > 0 && `순위에 없는 업체: ${unranked.join(', ')}`,
    review.rankingBasisReason && `순위 기준: ${review.rankingBasisReason}`,
    review.earlyDecision?.reason && `회신 기한 전에 진행한 이유: ${review.earlyDecision.reason}`,
    review.isFallbackModel && '추천 이유는 대체 모델이 썼어요.',
  ].filter((n) => !!n) : []
  return (
    <>
    <Card title="최종 검토" box={box}>
      <div role="status" className="card-body">
        {selected && !picked && <p>{selected}</p>}
        {busy && <p className="muted">{locked ? '최종 검토판을 불러오고 있어요.' : '순위를 정하고 있어요.'}</p>}
        {error && <p className="err">{error}</p>}
        {why && !review && !busy && <p>{why}</p>}
        {asks && !review && !busy && <p>회신 기한이 남았는데 견적을 받지 못한 업체가 있어요. 지금 진행하는 이유를 써 주세요.</p>}
        {locked && review === null && <p>만들어 둔 최종 검토판이 없어요.</p>}
        {!locked && !review && !asks && !busy && !error && <p>{ready ? '유효한 견적의 순위와 추천 이유를 정리해 드려요.' : '유효한 견적이 있어야 순위를 볼 수 있어요.'}</p>}
        {review && !busy && <p>{ranked.length ? rankingOf(review) : '순위를 매길 수 있는 업체가 없어요.'}</p>}
        {picked && <p><b>선정한 업체: {review.rows.find((r) => r.rfqVendorId === picked.rfqVendorId)?.vendorName ?? '업체명 없음'}</b>{picked.reason && ` · ${picked.reason}`} · {whenOf(picked.selectedAt)}</p>}
      </div>
      {ranked.length > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th className="r">최종 금액</th><th>예상 입고일</th><th>추천 이유</th></tr></thead>
            <tbody>
              {ranked.map((r) => (
                <tr key={r.id} className={r.rfqVendorId === picked?.rfqVendorId ? 'on' : undefined}>
                  <th scope="row" className="vname"><span className="rank">{r.rank}</span><b>{r.name}</b></th>
                  <td className="r">{r.amount}</td>
                  <td>{r.arrival}{r.meets && <span className="sub">{r.meets}</span>}</td>
                  <td className="why">{r.reason ?? '추천 이유가 아직 없어요.'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {notes.length > 0 && <div className="card-note">{notes.map((n) => <p key={n as string}>{n}</p>)}</div>}
      {!locked && !review && ready && (
        <form onSubmit={(e) => { e.preventDefault(); void make() }}>
          {asks && (
            <div className="card-form">
              <div className="field">
                <label htmlFor={id + 'reason'}>먼저 진행하는 이유</label>
                <input id={id + 'reason'} value={reason} required pattern=".*\S.*" title="이유를 써 주세요" maxLength={500} autoComplete="off" onChange={(e) => onReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }} />
              </div>
            </div>
          )}
          <div className="card-foot"><button type="submit" className="btn btn-pri" disabled={busy || waiting}>{asks ? '이유 남기고 순위 보기' : '순위 보기'}</button></div>
        </form>
      )}
      {locked && error && <div className="card-foot"><button type="button" className="btn btn-sec" onClick={() => { onStay(); box.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button></div>}
    </Card>
    {picked && <TransferCard lineId={lineId} held={held} from={selected ? box : undefined} onStay={onStay} onGone={onGone} onSignedOut={onSignedOut} />}
    {!locked && review && !picked && ranked.length > 0 && (
      <SelectCard lineId={lineId} review={review} held={held} waiting={waiting} onReview={setReview} onStay={onStay} onSending={onSending} onSelected={onSelected} onSignedOut={onSignedOut} onRefused={(code) => {
        if (!onRefused(code, NOT_SELECTED)) return false
        setReview(undefined) // 비교표가 그대로여도 검토판은 새로 받아야 함
        return true
      }} />
    )}
    </>
  )
}
