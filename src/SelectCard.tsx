import { useEffect, useId, useRef, useState } from 'react'
import { api, type ApiError } from './api'
import { Card } from './Card'
import { rankedOf, type Review } from './review'
import { dateOf } from './rfq'
import { blockedOf, excludedOf, keyFor, recoveredOf, selectedOf, staysUnsure, targetOf, UNSURE, unselectedOf, type Targets } from './select'

type Props = {
  lineId: string
  review: Review
  held: boolean // 보류 중
  waiting: boolean // 비교표를 다시 계산하는 중이라 이 검토판이 곧 바뀜
  onReview: (review: Review) => void
  onStay: () => void
  onSending: (sending: boolean) => void
  onSelected: (text: string) => void
  onRefused: (code: string) => boolean // 검토판부터 다시 봐야 하면 true
  onSignedOut: () => void
}

const keys = new Map<string, string>() // 응답을 못 받고 닫았다 다시 눌러도 한 번만 나가게 화면 밖에 둠
const unsureLines = new Set<string>() // 선정 요청을 보냈는데 됐는지 모르는 품목. 카드를 새로 열어도 알림

const running = new Map<string, Promise<string>>() // 품목마다 처리하는 중인 선정. 그사이 카드를 새로 열어도 다른 업체를 또 고르지 않게 함
const SELECTING = '업체를 선정하고 있어요.'

// 업체 선정과 ERP 전송을 한 번에 승인함(U-096). 되돌릴 수 없음
export function SelectCard({ lineId, review, held, waiting, onReview, onStay, onSending, onSelected, onRefused, onSignedOut }: Props) {
  const [found, setFound] = useState<Targets>()
  const [state, setState] = useState<'loading' | 'done' | 'none' | 'failed'>('loading') // none이면 전송 묶음이 아직 없음
  const [error, setError] = useState<string>()
  const [doing, setDoing] = useState(running.has(lineId) ? SELECTING : undefined)
  const [tries, setTries] = useState(0)
  const [picked, setPicked] = useState<{ rfqVendorId: string; name: string }>()
  const [reason, setReason] = useState('')
  const box = useRef<HTMLElement>(null)
  const sure = useRef<HTMLDialogElement>(null)
  const openedAt = useRef(0)
  const id = useId()
  const reviewPath = `/final-reviews/${encodeURIComponent(review.quoteComparisonId)}`

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    setState('loading')
    // 다시 확인할 때는 그사이 붙은 추천 이유도 함께 읽음
    void Promise.all([
      api<Targets>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/erp-transfer-targets`, { signal }),
      tries ? api<Review>('GET', reviewPath, { signal }).then((data) => {
        if (signal.aborted) return
        if (data.selection) onSelected(recoveredOf(found)) // 응답을 못 받았어도 선정은 됨
        else onReview(data)
      }) : undefined,
    ]).then(([data]) => {
      setFound(data)
      setState('done')
    }, (e: ApiError) => {
      if (signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      setFound(undefined)
      setState(e.code === 'NOT_FOUND' ? 'none' : 'failed')
      if (e.code !== 'NOT_FOUND') setError((old) => old ?? e.message)
    })
    return () => stop.abort()
  }, [lineId, reviewPath, tries])

  const again = () => {
    if (box.current?.contains(document.activeElement)) { // 기다리는 동안 입력창을 쓰고 있으면 그대로 둠
      onStay()
      box.current.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    }
    setTries((n) => n + 1)
  }

  const hold = () => {
    onStay()
    box.current!.focus({ preventScroll: true }) // 저장하는 동안 누른 버튼을 쓸 수 없음
  }

  const run = async (what: string, work: () => Promise<void>, selecting = true) => {
    setDoing(what)
    setError(undefined)
    onSending(true)
    try {
      await work()
    } catch (e) {
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      if (!box.current || onRefused((e as ApiError).code)) return
      setError(unselectedOf(e as ApiError, selecting))
      again()
    } finally {
      setDoing(undefined)
      onSending(false)
    }
  }

  useEffect(() => { // 앞 카드에서 보낸 선정이 끝나면 그 결과를 보여 줌
    const sent = running.get(lineId)
    if (sent) void run(SELECTING, () => sent.then(onSelected))
  }, [lineId])

  // U-142
  const acknowledge = () => run('저장하고 있어요.', async () => {
    const { fallbackAckAt } = await api<{ fallbackAckAt: string }>('POST', `/comparisons/${encodeURIComponent(review.quoteComparisonId)}/fallback-review/acknowledge`, { body: {} })
    onReview({ ...review, fallbackAckAt })
  }, false)

  const select = () => {
    if (Date.now() - openedAt.current < 500) return // 창을 여는 단추를 두 번 눌러 바로 넘어가지 않게 함
    sure.current!.close()
    const body = { quoteComparisonId: review.quoteComparisonId, rfqVendorId: picked!.rfqVendorId, selectionReason: reason.trim(), draftId: found!.draftId, versionNo: found!.versionNo, approvedPayloadHash: found!.payloadHash }
    const lost = unsureLines.has(lineId)
    unsureLines.add(lineId)
    const sent = api<{ status: string }>('POST', `/purchase-request-lines/${encodeURIComponent(lineId)}/erp-transfers`, { body, idempotencyKey: keyFor(keys, JSON.stringify(body)) }).then(({ status }) => {
      unsureLines.delete(lineId)
      return selectedOf(status)
    }, (e: ApiError) => {
      if (!staysUnsure(e, lost)) unsureLines.delete(lineId)
      throw e
    }).finally(() => running.delete(lineId))
    running.set(lineId, sent)
    hold()
    void run(SELECTING, () => sent.then(onSelected))
  }

  const today = dateOf(new Date())
  const blocked = found && blockedOf(found)
  const needsAck = review.isFallbackModel && !review.fallbackAckAt
  const out = found ? excludedOf(found) : []
  const count = found?.targets.length ?? 0
  const unsure = unsureLines.has(lineId) && !doing
  const locked = !!doing || waiting || state === 'loading'
  return (
    <Card title="업체 선정과 ERP 전송" meta={count > 0 && `보낼 견적 ${count}건`} decide box={box}>
      <div className="card-body">
        <div role="status">
          {doing && <p className="muted">{doing}</p>}
          {unsure && <p className="err">{UNSURE}</p>}
          {error && !doing && <p className="err">{error}</p>}
          {state === 'loading' && !doing && <p className="muted">ERP로 보낼 견적을 확인하고 있어요.</p>}
          {state === 'none' && <p>ERP로 보낼 견적 목록을 벤핏이 아직 준비하지 못했어요. 준비되면 업체를 선정할 수 있어요.</p>}
          {held && <p>보류 중이라 업체를 선정할 수 없어요. 재개한 뒤 선정해 주세요.</p>}
          {blocked && <p>{blocked}</p>}
          {found && !blocked && needsAck && <p>대체 모델이 추천 이유를 썼어요. 이유를 확인해야 업체를 선정할 수 있어요.</p>}
        </div>
        {found && <p>{count ? '선정하지 않은 업체의 견적도 함께 보내요.' : 'ERP로 보낼 견적이 없어요. 선정 결과만 저장해요.'}</p>}
      </div>
      {count > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>ERP로 보낼 견적</th><th className="r">최종 금액</th><th>납기</th></tr></thead>
            <tbody>
              {found!.targets.map((t) => {
                const { amount, due, expired } = targetOf(t, today)
                return (
                  <tr key={t.rfqVendorId}>
                    <th scope="row" className="vname"><b>{t.vendorName}</b>{expired && <span>견적 유효기한이 지났어요</span>}</th>
                    <td className="r">{amount}</td>
                    <td>{due}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="card-note">
        {out.length > 0 && <p>보내지 않는 견적: {out.join(', ')}</p>}
        <p>ERP는 견적을 받기만 하고, 발주는 ERP 담당자가 확정해요.</p>
      </div>
      {(state === 'none' || state === 'failed' || blocked || unsure || (found && (needsAck || !held))) && (
        <div className="card-foot">
          {(state === 'none' || state === 'failed' || blocked || unsure) && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => { setError(undefined); again() }}>다시 확인</button>}
          {found && !blocked && (needsAck
            ? <button type="button" className="btn btn-pri" disabled={locked} onClick={() => { hold(); void acknowledge() }}>추천 이유를 확인했어요</button>
            : !held && rankedOf(review.rows).map(({ rfqVendorId, name }, i) => (
              <button key={rfqVendorId} type="button" className={`btn ${i ? 'btn-sec' : 'btn-pri'}`} disabled={locked} onClick={() => { if (picked?.rfqVendorId !== rfqVendorId) setReason(''); setPicked({ rfqVendorId, name }); openedAt.current = Date.now(); sure.current!.showModal() }}>{name} 선정하기</button>
            )))}
        </div>
      )}
      <dialog ref={sure} aria-labelledby={id + 'ask'}>
        <h2 id={id + 'ask'}>{picked?.name} 업체를 선정할까요?</h2>
        <p>{count ? `승인하면 견적 ${count}건이 ERP로 바로 전송되고 되돌릴 수 없어요.` : '선정하면 되돌릴 수 없어요.'} 선정한 업체와 이유는 벤핏에만 저장해요.</p>
        <form onSubmit={(e) => { e.preventDefault(); select() }}>
          <div className="field">
            <label htmlFor={id + 'reason'}>선정 이유</label>
            <input id={id + 'reason'} value={reason} required pattern=".*\S.*" title="이유를 써 주세요" autoFocus maxLength={500} autoComplete="off" onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() } /* 되돌릴 수 없어 버튼으로만 승인함 */} />
          </div>
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="submit" className="btn btn-pri">{count ? '선정하고 ERP로 보내기' : '선정하기'}</button>
        </form>
      </dialog>
    </Card>
  )
}
