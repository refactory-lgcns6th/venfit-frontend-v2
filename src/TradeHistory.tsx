import { useEffect, useId, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { NO_TRADE, tradesOf, type Trades } from './recommend'

type Props = { lineId: string; vendorId: number; onSignedOut: () => void }

// U-042. ERP를 그때그때 조회해 느리거나 실패할 수 있어 근거와 따로 불러옴
export function TradeHistory({ lineId, vendorId, onSignedOut }: Props) {
  const [found, setFound] = useState<Trades>()
  const [failed, setFailed] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLElement>(null)
  const id = useId()

  useEffect(() => {
    const stop = new AbortController()
    setFailed(undefined)
    api<Trades>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/vendors/${vendorId}/trade-history`, { signal: stop.signal }).then(setFound, (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      setFailed(goneOf(e, '거래 실적을') ?? (e.code === 'ERP_FORBIDDEN' ? { text: 'ERP 조회 권한이 없어 거래 실적을 볼 수 없어요. ERP 담당자에게 권한을 확인해 주세요.' } : { text: 'ERP에서 거래 실적을 불러오지 못했어요. 실적이 없다는 뜻은 아니에요.', again: true }))
    })
    return () => stop.abort()
  }, [lineId, vendorId, tries])

  const trades = found && tradesOf(found)
  const list = (rows: NonNullable<typeof trades>) => (
    <ul className="evs">
      {rows.map((t, i) => (
        <li className="ev" key={i}>
          <div className="ev-top">{t.name}<span className="ev-side">{t.day}</span></div>
          <p>{t.text}</p>
          {t.note && <p className="muted">{t.note}</p>}
        </li>
      ))}
    </ul>
  )
  return (
    <section className="panel-part" ref={box} tabIndex={-1} aria-labelledby={id}>
      <h3 className="panel-sec" id={id}>과거 거래 실적</h3>
      <div role="status" className="panel-state">
        {!found && !failed && <p className="muted">ERP에서 거래 실적을 불러오고 있어요.</p>}
        {failed && <p className="err">{failed.text}</p>}
        {found && !trades?.length && <p className="muted">{NO_TRADE[found.status] ?? NO_TRADE.NONE}</p>}
      </div>
      {failed?.again && <button type="button" className="btn btn-sec" onClick={() => { box.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button>}
      {!!trades?.length && list(trades.slice(0, 5))}
      {!!trades && trades.length > 5 && <details><summary>이전 거래 {trades.length - 5}건 더 보기</summary>{list(trades.slice(5))}</details>}
    </section>
  )
}
