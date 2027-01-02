import { useId, useRef, useState } from 'react'
import { api } from './api'
import { settleable, titleOf, type Quote } from './quote'
import { keepUnsent, unsentOf } from './unsent'
import { useQuoteSave } from './useQuoteSave'

// unsettled: 이 업체의 어느 견적이 최신인지 아직 정해지지 않음
type Props = { empNo: string; quote: Quote; unsettled: boolean; closed: boolean; onChanged: () => void; onGone: (text: string) => void; onSignedOut: () => void }

// 어느 견적이 최신인지 담당자가 정함(U-128). 같은 요청을 다시 보내도 결과가 같음
export function LatestForm({ empNo, quote, unsettled, closed, ...on }: Props) {
  const path = `/rfq-vendors/${encodeURIComponent(quote.rfqVendorId)}/latest-quote`
  const key = `${path}?${quote.quoteId}` // 업체의 견적마다 따로 정함
  const [reason, setReason] = useState(() => unsentOf(empNo, key))
  const [asking, setAsking] = useState(false) // 묻는 동안 견적이 바뀌어도 창을 그대로 둠
  const open = !closed && unsettled && settleable(quote)
  const { box, saving, status, hidden, save } = useQuoteSave(key, open, on)
  const sure = useRef<HTMLDialogElement>(null)
  const openedAt = useRef(0)
  const id = useId()
  const change = (next: string) => {
    setReason(next)
    keepUnsent(empNo, key, next)
  }
  const send = () => {
    if (Date.now() - openedAt.current < 500) return // 창을 여는 단추를 두 번 눌러 바로 넘어가지 않게 함
    sure.current!.close()
    save(() => api('PUT', path, { body: { quoteId: quote.quoteId, ...(reason.trim() && { reason: reason.trim() }) } }), '최신 견적을', '정해졌는지 확인하지 못했어요. 다시 정해도 결과가 같아요.', () => {
      change('')
      return '최신 견적으로 정했어요. 비교표는 다시 계산해야 바뀌어요.'
    })
  }

  if (hidden && !asking) return null
  return (
    <section className="fix" ref={box} tabIndex={-1} aria-label={`${titleOf(quote)} 최신으로 정하기`}>
      {open && <p><button type="button" className="btn btn-sec" disabled={saving} aria-label={`${titleOf(quote)} 이 견적을 최신으로 정하기`} onClick={() => { openedAt.current = Date.now(); setAsking(true); sure.current!.showModal() }}>이 견적을 최신으로 정하기</button></p>}
      {status}
      <dialog ref={sure} aria-labelledby={id + 'ask'} onClose={() => setAsking(false)} onKeyDown={(e) => e.stopPropagation() /* Esc가 패널까지 닫지 않게 함 */}>
        <h2 id={id + 'ask'}>이 견적을 최신으로 정할까요?</h2>
        <p>{titleOf(quote)}</p>
        <p>이 업체의 다른 견적은 이전 견적이 되고 되돌릴 수 없어요. 정한 견적도 최종 금액과 납기가 확인돼야 비교에 들어가요.</p>
        <form onSubmit={(e) => e.preventDefault()}>
          <div className="field">
            <label htmlFor={id + 'reason'}>사유 (선택)</label>
            <input id={id + 'reason'} value={reason} autoFocus maxLength={500} autoComplete="off" onChange={(e) => change(e.target.value)} />
          </div>
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="button" className="btn btn-pri" onClick={send}>최신으로 정하기</button>
        </form>
      </dialog>
    </section>
  )
}
