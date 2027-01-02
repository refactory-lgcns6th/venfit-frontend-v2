import { amount } from './format.ts'

// U-070에서 쓰는 값
export type Quote = {
  quoteId: string
  sourceDocId?: string | null
  sourceSelectionRequired?: boolean // 첨부 PDF가 여럿이라 견적서를 골라야 함
  finalAmount: string | null
  fieldStatus: Record<string, { status?: string; evidence?: string } | undefined>
  sourceLocations: Record<string, string | { mail?: string; pdf?: string } | undefined>
}

export const BASIS: Record<string, string> = { BUSINESS_DAYS: '영업일', CALENDAR_DAYS: '달력일', UNKNOWN: '영업일인지 달력일인지 확인 안 됨' }

export const NAMES: Record<string, string> = {
  itemMatch: '품목 일치', rawItemText: '품목', quotedQty: '수량', uom: '단위', finalAmount: '최종 금액', unitPrice: '단가', deliveryDate: '납기일', leadTimeDays: '납기 일수', leadTimeBasis: '영업일·달력일', deliveryRaw: '납기 원문',
  moq: '최소 주문', priceTerms: '가격 조건', paymentTerms: '결제 조건', validUntil: '유효기한', vendorQuoteNo: '견적번호',
}

export const won = (v: string) => `${Number(v).toLocaleString('ko-KR')}원`
export const day = (v: string) => new Date(`${v}T00:00:00Z`).toLocaleDateString('ko-KR', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })
export const place = (at: Quote['sourceLocations'][string]) => typeof at === 'string' ? at : at && [at.mail && `본문 ${at.mail}`, at.pdf && `PDF ${at.pdf}`].filter(Boolean).join(', ')

// 납기일과 납기 일수는 한쪽이 날짜, 다른 쪽이 일수로 올 수 있음. 숫자나 날짜가 아니면 원문 그대로 보임
export function shown(name: string, value: string, uom: string | null) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return day(value)
  if (name === 'leadTimeBasis') return BASIS[value] ?? value
  if (!/^\d+(\.\d+)?$/.test(value)) return value
  if (['finalAmount', 'unitPrice'].includes(name)) return won(value)
  if (['quotedQty', 'moq'].includes(name)) return amount(value, uom)
  return ['deliveryDate', 'leadTimeDays'].includes(name) ? `${Number(value)}일` : value
}
