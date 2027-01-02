import { amount } from './format.ts'
import { BASIS, day, place, won, type Quote } from './quote.ts'

// U-072와 U-082에서 쓰는 값
export type CompareRow = {
  quoteComparisonRowId: string
  rfqVendorId: string
  vendorName: string | null
  quoteId?: string | null
  rawItemText?: string | null
  itemMatch?: { matched?: boolean; status?: string; reason?: string } | null
  inclusion: string
  inclusionReason?: string | null
  finalAmount?: string | null
  unitPrice?: string | null
  moq?: string | null
  priceTerms?: string | null
  paymentTerms?: string | null
  validUntil?: string | null
  expectedArrivalDate?: string | null
  arrivalBasis?: { kind?: string; leadTimeDays?: number; deliveryRaw?: string } | null
  meetsRequestedDate?: boolean | null
}
export type Comparison = {
  quoteComparisonId: string
  item: { erpItemCode: string | null; itemName: string | null; specs?: unknown }
  basisQty: string
  basisUom: string
  requestedDeliveryDate: string | null
  assumedOrderDate: string
  calendarKey: string
  rows: CompareRow[]
  createdAt: string
}

export const INCLUSION: Record<string, string> = { INCLUDED: '유효한 견적', REFERENCE_ONLY: '참고만', EXCLUDED: '비교에서 제외', HOLD: '비교 보류', NO_REPLY: '회신 없음' }

function basisOf({ kind, leadTimeDays, deliveryRaw }: NonNullable<CompareRow['arrivalBasis']>) {
  if (kind === 'FIXED_DATE') return '업체가 정한 날짜'
  if (leadTimeDays != null) return `가정 발주일부터 ${BASIS[kind ?? ''] ?? ''} ${leadTimeDays}일`
  return deliveryRaw && `원문: ${deliveryRaw}`
}

const meetsOf = (met?: boolean | null) => met == null ? undefined : met ? '희망 입고일에 맞아요' : '희망 입고일보다 늦어요'
export const arrivalOf = (r: Pick<CompareRow, 'expectedArrivalDate' | 'meetsRequestedDate'>) => [r.expectedArrivalDate && day(r.expectedArrivalDate), meetsOf(r.meetsRequestedDate)]

type Checked = Pick<Quote, 'fieldStatus' | 'sourceLocations' | 'finalAmount'> // U-070. 비교표에는 담당자가 확인한 근거와 원문 위치가 없음
const because = (why?: string) => why ? ` 근거: ${why}` : ''

// 요청한 품목과 같은 제품으로 본 근거
export function matchOf({ quoteId, itemMatch }: Pick<CompareRow, 'quoteId' | 'itemMatch'>, q?: Checked | null) {
  if (!itemMatch) return quoteId ? '요청한 품목과 같은지 확인 안 됨' : undefined // 읽지 못한 견적에는 값이 없음
  const { status, evidence } = q?.fieldStatus.itemMatch ?? {}
  if (status === 'MISMATCH') return `담당자가 요청한 품목과 다르다고 표시했어요.${because(evidence)}`
  if (itemMatch.status === 'BUYER_CONFIRMED') return `담당자가 요청한 품목과 같은 것을 확인했어요.${because(evidence)}`
  const raw = q?.fieldStatus.rawItemText // 담당자가 품목 표기를 고쳐 일치가 되면 itemMatch에 근거가 없음
  if (itemMatch.matched) return `요청한 품목과 같은 제품으로 봤어요.${because(itemMatch.reason ?? (raw?.status === 'BUYER_CONFIRMED' ? raw.evidence : undefined))}`
  return `요청한 품목과 같은지 확인 안 됨${itemMatch.reason ? ` · 참고: ${itemMatch.reason}` : ''}` // 읽은 의견은 같다고 해도 규격이 달라 일치가 아닐 수 있음
}

// 최종 금액의 원문 위치. 비교표를 만든 뒤에 견적 값이 바뀌었으면 그 금액의 위치가 아님
export function amountFrom({ finalAmount }: Pick<CompareRow, 'finalAmount'>, q?: Checked | null) {
  if (!q || !finalAmount || finalAmount !== q.finalAmount) return
  const { status, evidence } = q.fieldStatus.finalAmount ?? {}
  if (status === 'BUYER_CONFIRMED') return `담당자가 확인한 값이에요.${because(evidence)}`
  const at = place(q.sourceLocations.finalAmount)
  return at && `위치: ${at}`
}

// 견적이 없는 업체는 값을 비우고, 견적은 있는데 확인하지 못한 값은 확인 안 됨으로 남김
export function cellsOf(r: CompareRow, uom: string, today: string) {
  const none = r.quoteId ? '확인 안 됨' : '-'
  return {
    standing: [INCLUSION[r.inclusion] ?? '확인 필요', r.inclusionReason].filter(Boolean).join(' · '),
    amount: r.finalAmount ? won(r.finalAmount) : none,
    unitPrice: r.unitPrice && `단가 ${won(r.unitPrice)}`,
    arrival: r.expectedArrivalDate ? day(r.expectedArrivalDate) : none,
    basis: r.arrivalBasis && basisOf(r.arrivalBasis),
    meets: meetsOf(r.meetsRequestedDate),
    terms: [
      r.moq && `최소 주문 ${r.inclusion === 'INCLUDED' ? amount(r.moq, uom) : `${amount(r.moq)} (단위 확인 안 됨)`}`, // 유효한 견적만 요청한 단위와 같은 것이 확인됨
      r.priceTerms && `가격 ${r.priceTerms}`,
      r.paymentTerms && `결제 ${r.paymentTerms}`,
      r.validUntil && `유효기한 ${day(r.validUntil)}${r.validUntil < today ? ' · 기한이 지났어요' : ''}`,
    ].filter((t) => !!t) as string[],
  }
}

export function summaryOf(rows: CompareRow[]) {
  const n = rows.filter((r) => r.inclusion === 'INCLUDED').length
  return n ? `업체 ${rows.length}곳 중 ${n}곳의 견적이 유효해요.` : '아직 유효한 견적이 없어요. 확인된 값만 참고로 보여 드려요.'
}

// 유효한 견적의 금액 막대. 차이가 작아도 보이게 최저가를 40%, 최고가를 60%로 둠. 실제 차액은 글자로 보임
export function barsOf(rows: CompareRow[]) {
  const all = rows.flatMap((r) => r.inclusion === 'INCLUDED' && r.finalAmount ? [{ id: r.rfqVendorId, name: r.vendorName ?? '업체명 없음', amount: Number(r.finalAmount) }] : [])
  if (all.length < 2) return []
  const min = Math.min(...all.map((b) => b.amount))
  const max = Math.max(...all.map((b) => b.amount))
  return all.map(({ id, name, amount }) => ({ id, name, best: amount === min, width: 40 + (20 * (amount - min)) / (max - min || 1), text: `${won(String(amount))} · ${amount === min ? '최저' : `+${won(String(amount - min))}`}` }))
}
