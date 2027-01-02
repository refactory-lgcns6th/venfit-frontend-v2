import { useId, useState } from 'react'
import { bodyOf, dateOf, sentAny, valuesOf, type Rfq, type Typed } from './rfq'

type Props = { id: string; /* 카드 아래쪽의 만들기 버튼과 이음 */ lineId: string; rfq: Rfq | null; vendorIds: number[]; locked: boolean; onSubmit: (body: unknown) => void }

const kept = new Map<string, Typed>() // 다른 대화에 다녀오거나 거절돼도 쓰던 값이 남게 함
export const forget = (lineId: string) => { kept.delete(lineId) }

export function RfqForm({ id, lineId, rfq, vendorIds, locked, onSubmit }: Props) {
  const [typed, setTyped] = useState<Typed>(() => kept.get(lineId) ?? {})
  const key = useId()
  const values = valuesOf(rfq, typed)
  const fixed = sentAny(rfq)
  const field = (name: keyof Typed, label: string, more: object) => (
    <div className="field">
      <label htmlFor={key + name}>{label}</label>
      <input id={key + name} value={values[name]} autoComplete="off" {...more} onChange={(e) => {
        const next = { ...typed, [name]: e.target.value }
        kept.set(lineId, next)
        setTyped(next)
      }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }} />
    </div>
  )
  return (
    <form id={id} className="card-form" aria-label="견적요청 초안" onSubmit={(e) => { e.preventDefault(); if (!locked) onSubmit(bodyOf(rfq, vendorIds, values)) }}>
      {field('deadline', '회신 기한', { type: 'date', required: true, min: dateOf(new Date()), max: '9999-12-31' })}
      {!fixed && field('deliveryPlace', '납품 장소 (선택)', {})}
      {!fixed && field('paymentTerms', '결제 조건 (선택)', {})}
      {fixed && <p className="note">납품 장소와 결제 조건은 이미 보낸 견적요청과 같아요.</p>}
    </form>
  )
}
