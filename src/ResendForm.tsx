import { useEffect, useId, useRef, useState } from 'react'
import { api, goneOf, type ApiError } from './api'
import { dateOf } from './rfq'
import { blockedOf, excludedOf, targetOf, type Targets } from './select'

type Props = {
  lineId: string
  draftId: string
  held: boolean // 보류 중. 목록은 고칠 수 있고 승인만 막힘
  round: number // 바뀌면 목록을 다시 읽음
  received: string[] // 앞서 ERP에 접수된 업체
  locked: boolean
  onStay: () => void
  onGone: () => void // 위의 표도 볼 수 없게 됐을 수 있음
  onPrepare: () => void
  onExclude: (found: Targets, out: { rfqVendorId: string; reason: string }) => void
  onSend: (found: Targets) => void
  onSignedOut: () => void
}

// 선정한 뒤 다시 보낼 견적을 확인하고 승인함(U-095, U-129, U-131). 보내면 되돌릴 수 없음
export function ResendForm({ lineId, draftId, held, round, received, locked, onStay, onGone, onPrepare, onExclude, onSend, onSignedOut }: Props) {
  const [found, setFound] = useState<Targets>()
  const [error, setError] = useState<string>()
  const [tries, setTries] = useState(0)
  const [asked, setAsked] = useState<Targets['targets'][number]>() // 빼려는 업체. 없으면 전송 승인을 물어봄
  const [reason, setReason] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const sure = useRef<HTMLDialogElement>(null)
  const openedAt = useRef(0)
  const id = useId()

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    setFound(undefined)
    setError(undefined)
    api<Targets>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/erp-transfer-targets`, { signal }).then((data) => {
      if (data.draftId === draftId) setFound(data)
      else setError('그사이 새 전송이 생겼어요. 이 대화를 다시 열어 주세요.')
    }, (e: ApiError) => {
      if (signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      if (goneOf(e, '')) onGone()
      setError(`보낼 견적을 불러오지 못했어요. ${e.message}`)
    })
    return () => stop.abort()
  }, [lineId, draftId, round, tries])

  const ask = (vendor?: Targets['targets'][number]) => {
    onStay()
    setAsked(vendor)
    setReason('')
    openedAt.current = Date.now()
    sure.current!.showModal()
  }
  const go = () => {
    if (Date.now() - openedAt.current < 500) return // 창을 여는 단추를 두 번 눌러 바로 넘어가지 않게 함
    sure.current!.close()
    if (asked) onExclude(found!, { rfqVendorId: asked.rfqVendorId, reason: reason.trim() })
    else onSend(found!)
  }

  const today = dateOf(new Date())
  const count = found?.targets.length ?? 0
  const blocked = found && blockedOf(found)
  const out = found ? excludedOf(found) : []
  return (
    <div className="card-part" ref={box} tabIndex={-1} role="group" aria-label="보낼 견적">
      <div role="status" className="card-body">
        {!found && !error && <p className="muted">보낼 견적을 확인하고 있어요.</p>}
        {error && <p className="err">{error}</p>}
        {found && <p>{count ? `보낼 견적 ${count}건. 승인해야 ERP로 보내요.` : '보낼 수 있는 견적이 없어요.'}</p>}
        {held && count > 0 && <p>보류 중이라 ERP로 보낼 수 없어요. 재개한 뒤 승인해 주세요.</p>}
        {blocked && <p>{blocked}</p>}
      </div>
      {count > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>ERP로 보낼 견적</th><th className="r">최종 금액</th><th>납기</th><th><span className="sr">빼기</span></th></tr></thead>
            <tbody>
              {found!.targets.map((t) => {
                const { amount, due, expired } = targetOf(t, today)
                return (
                  <tr key={t.rfqVendorId}>
                    {/* 접수된 뒤 다시 보냈다가 거절된 업체는 U-097이 마지막 거절만 주어 여기서 알 수 없음. 그래서 확인 창에서 늘 알림 */}
                    <th scope="row" className="vname"><b>{t.vendorName}</b>{expired && <span>견적 유효기한이 지났어요</span>}{received.includes(t.rfqVendorId) && <span>이미 접수된 업체예요. 보내면 ERP에 접수된 견적이 이 견적으로 바뀌어요.</span>}</th>
                    <td className="r">{amount}</td>
                    <td>{due}</td>
                    <td className="r"><button type="button" className="link" aria-label={`${t.vendorName} 보내지 않기`} disabled={locked} onClick={() => ask(t)}>보내지 않기</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {out.length > 0 && <div className="card-note"><p>보내지 않는 견적: {out.join(', ')}</p></div>}
      <div className="card-foot">
        {error && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => { onStay(); box.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>보낼 견적 다시 불러오기</button>}
        {count > 0 && !blocked && !held && <button type="button" className="btn btn-pri" disabled={locked} onClick={() => ask()}>ERP로 보내기</button>}
        {found && <button type="button" className="btn btn-sec" disabled={locked} onClick={onPrepare}>목록 처음부터 다시 준비하기</button>}
      </div>
      <dialog ref={sure} aria-labelledby={id}>
        <h2 id={id}>{asked ? `${asked.vendorName} 견적을 보내지 않을까요?` : `견적 ${count}건을 ERP로 보낼까요?`}</h2>
        <p>{asked ? `이번 목록에서만 빠져요. ${received.includes(asked.rfqVendorId) ? 'ERP에는 앞서 접수된 견적이' : '앞서 ERP에 접수된 견적이 있으면'} 그대로 남아요. 보낼 견적이 남지 않으면 이 전송은 여기서 끝날 수 있어요.` : '승인하면 ERP로 바로 전송되고 되돌릴 수 없어요. 앞서 ERP에 접수된 견적이 있는 업체는 이번에 보내는 견적으로 바뀌어요.'}</p>
        <form onSubmit={(e) => { e.preventDefault(); go() }}>
          {asked && (
            <div className="field">
              <label htmlFor={id + 'reason'}>보내지 않는 이유</label>
              <input id={id + 'reason'} value={reason} required pattern=".*\S.*" title="이유를 써 주세요" autoFocus maxLength={500} autoComplete="off" onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() } /* 남은 견적이 없으면 전송이 끝나므로 버튼으로만 저장함 */} />
            </div>
          )}
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="submit" className="btn btn-pri">{asked ? '이 견적 빼기' : '승인하고 보내기'}</button>
        </form>
      </dialog>
    </div>
  )
}
