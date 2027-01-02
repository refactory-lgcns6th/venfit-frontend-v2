import { useEffect, useId, useRef, useState } from 'react'
import { afterOf, changesOf, type AfterQuote } from './after'
import { api, goneOf, type ApiError } from './api'
import { momentOf } from './format'

type Props = {
  lineId: string
  round: number // 바뀌면 다시 읽음
  active: boolean // 끝나지 않은 전송이 있으면 새 목록을 만들 수 없음
  locked: boolean
  onStay: () => void
  onRetry: () => void // 견적이 없으면 이 영역이 사라지므로 초점을 카드로 옮김
  onGone: () => void // 위의 표도 볼 수 없게 됐을 수 있음
  onDecide: (quote: AfterQuote, again: boolean, reason: string) => void
  onSignedOut: () => void
}

// ERP 전송이 끝난 뒤에 온 견적을 다시 보낼지 담당자가 정함(U-065, U-066). 다시 보내기로 해도 목록만 만들고 보내지 않음
export function AfterQuotes({ lineId, round, active, locked, onStay, onRetry, onGone, onDecide, onSignedOut }: Props) {
  const [list, setList] = useState<AfterQuote[]>([])
  const [failed, setFailed] = useState(false)
  const [reading, setReading] = useState(true)
  const [tries, setTries] = useState(0)
  const [asked, setAsked] = useState<{ quote: AfterQuote; again: boolean }>()
  const [reason, setReason] = useState('')
  const sure = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    setReading(true)
    api<AfterQuote[]>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/post-handoff-quotes`, { signal }).then((data) => {
      setList(data.filter((q) => q.rehandoffDecision !== 'REAPPLY')) // 다시 보내기로 한 견적은 전송 목록에 나옴
      setFailed(false)
      setReading(false)
    }, (e: ApiError) => {
      if (signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      if (goneOf(e, '')) onGone()
      setList([]) // 그사이 정했을 수 있는 견적을 남기지 않음
      setFailed(true)
      setReading(false)
    })
    return () => stop.abort()
  }, [lineId, round, tries])

  const ask = (quote: AfterQuote, again: boolean) => {
    onStay()
    setAsked({ quote, again })
    setReason('')
    sure.current!.showModal()
  }

  if (!list.length && !failed) return null
  return (
    <div className="card-part" role="group" aria-label="전송이 끝난 뒤에 온 견적">
      <div role="status" className="card-body">
        {failed && reading ? <p className="muted">전송이 끝난 뒤에 온 견적이 있는지 확인하고 있어요.</p> : failed ? <p className="err">전송이 끝난 뒤에 온 견적이 있는지 확인하지 못했어요.</p> : <p>ERP 전송이 끝난 뒤에 온 견적이 {list.length}건 있어요.{active && ' 끝나지 않은 전송이 있어 지금은 새로 보낼 목록을 만들 수 없어요.'}</p>}
      </div>
      {list.length > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>전송이 끝난 뒤에 온 견적</th><th>바뀐 내용</th><th><span className="sr">정하기</span></th></tr></thead>
            <tbody>
              {list.map((q) => (
                <tr key={q.quoteId}>
                  <th scope="row" className="vname"><b>{q.vendorName}</b><span>{momentOf(q.receivedAt)} 도착</span></th>
                  <td className="why">{changesOf(q).map((text) => <span key={text} className="line">{text}</span>)}<span className="sub">{afterOf(q)}</span></td>
                  <td className="r">
                    {!active && <button type="button" className="link line" aria-label={`${q.vendorName} 새 견적으로 다시 보내기`} disabled={locked || reading} onClick={() => ask(q, true)}>다시 보내기</button>}
                    {!q.rehandoffDecision && <button type="button" className="link line" aria-label={`${q.vendorName} 새 견적 보내지 않기`} disabled={locked || reading} onClick={() => ask(q, false)}>보내지 않기</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {failed && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={locked || reading} onClick={() => { onRetry(); setTries((n) => n + 1) }}>새로 온 견적 다시 확인</button></div>}
      <dialog ref={sure} aria-labelledby={id}>
        <h2 id={id}>{asked && `${asked.quote.vendorName}의 새 견적${asked.again ? '으로 ERP에 다시 보낼까요?' : '을 보내지 않을까요?'}`}</h2>
        <p>{asked?.again ? '보낼 목록만 만들고 바로 보내지는 않아요. 목록을 만든 뒤에는 이 결정을 바꿀 수 없어요.' : 'ERP에 보낸 내용은 바뀌지 않아요. 나중에 다시 보내기로 바꿀 수 있어요.'}</p>
        <form onSubmit={(e) => { e.preventDefault(); sure.current!.close(); onDecide(asked!.quote, asked!.again, reason.trim()) }}>
          <div className="field">
            <label htmlFor={id + 'reason'}>이유</label>
            <input id={id + 'reason'} value={reason} required pattern=".*\S.*" title="이유를 써 주세요" autoFocus maxLength={500} autoComplete="off" onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() } /* 목록을 만들면 되돌릴 수 없으므로 버튼으로만 정함 */} />
          </div>
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="submit" className="btn btn-pri">{asked?.again ? '보낼 목록 만들기' : '보내지 않기'}</button>
        </form>
      </dialog>
    </div>
  )
}
