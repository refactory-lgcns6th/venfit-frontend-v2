import type { ApiError } from './api'
import { amount } from './format.ts'

export type Mismatch = { name: string; mailValue: string | null; mailLocation: string | null; pdfValue: string | null; pdfLocation: string | null }
// U-070에서 쓰는 값
export type Quote = {
  quoteId: string
  rfqVendorId: string
  versionNo: number
  relation: string
  convertStatus: string
  conversionFailure?: { code: string; message: string } | null // 지금 고른 PDF를 변환하지 못했을 때만 옴
  status: string
  isLatest: boolean
  isFirstValid: boolean
  sourceDocId?: string | null
  sourceSelectionRequired: boolean
  sourceCandidates: { rawDocId: string; name: string }[]
  vendorQuoteNo?: string | null
  rawItemText: string | null
  quotedQty: string | null
  uom: string | null
  finalAmount: string | null
  unitPrice?: string | null
  deliveryDate?: string | null
  leadTimeDays?: number | null
  leadTimeBasis?: string | null
  deliveryRaw?: string | null
  moq?: string | null
  priceTerms?: string | null
  paymentTerms?: string | null
  validUntil?: string | null
  fieldStatus: Record<string, { status?: string; evidence?: string } | undefined>
  sourceLocations: Record<string, string | { mail?: string; pdf?: string } | undefined>
  missingFields: string[] | null
  mismatches: Mismatch[]
}

export const BASIS: Record<string, string> = { BUSINESS_DAYS: '영업일', CALENDAR_DAYS: '달력일', UNKNOWN: '영업일인지 달력일인지 확인 안 됨' }

// 담당자가 고칠 수 있는 항목이기도 함
export const NAMES: Record<string, string> = {
  itemMatch: '품목 일치', rawItemText: '품목', quotedQty: '수량', uom: '단위', finalAmount: '최종 금액', unitPrice: '단가', deliveryDate: '납기일', leadTimeDays: '납기 일수', leadTimeBasis: '영업일·달력일', deliveryRaw: '납기 원문',
  moq: '최소 주문', priceTerms: '가격 조건', paymentTerms: '결제 조건', validUntil: '유효기한', vendorQuoteNo: '견적번호',
}

export const won = (v: string) => `${Number(v).toLocaleString('ko-KR')}원`
export const day = (v: string) => new Date(`${v}T00:00:00Z`).toLocaleDateString('ko-KR', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })
// 'pdf:L5'는 PDF를 글로 바꾼 파일의 줄이라 변환본이라고 적음
const spot = (at: string, from = '') => /^(mail|pdf):L\d+$/.test(at) ? `${at.startsWith('mail') ? '본문' : '변환본'} ${at.split(':L')[1]}번째 줄` : from + at
export const place = (at: Quote['sourceLocations'][string]) => typeof at === 'string' ? spot(at) : at && [at.mail && spot(at.mail, '본문 '), at.pdf && spot(at.pdf, 'PDF ')].filter(Boolean).join(', ')

// 납기일과 납기 일수는 한쪽이 날짜, 다른 쪽이 일수로 올 수 있음. 숫자나 날짜가 아니면 원문 그대로 보임
export function shown(name: string, value: string, uom: string | null) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return day(value)
  if (name === 'leadTimeBasis') return BASIS[value] ?? value
  if (!/^\d+(\.\d+)?$/.test(value)) return value
  if (['finalAmount', 'unitPrice'].includes(name)) return won(value)
  if (['quotedQty', 'moq'].includes(name)) return amount(value, uom)
  return ['deliveryDate', 'leadTimeDays'].includes(name) ? `${Number(value)}일` : value
}

const RELATIONS: Record<string, string> = { ORIGINAL: '최초 견적', SUPPLEMENT: '보완 견적', REVISED: '수정 견적' }
const MISSING: Record<string, string> = { itemMatch: '요청한 품목과 같은지', quotedQty: '수량', uom: '단위', finalAmount: '최종 금액', delivery: '납기', leadTimeBasis: '납기가 영업일인지 달력일인지' }

export const titleOf = (q: Pick<Quote, 'versionNo' | 'relation'>) => `${RELATIONS[q.relation] ?? '견적'} · ${q.versionNo}번째`

// 유효한 견적만 비교와 ERP 전송에 쓰임
export function standingOf(q: Pick<Quote, 'status' | 'convertStatus' | 'sourceSelectionRequired' | 'sourceCandidates' | 'isLatest' | 'isFirstValid' | 'missingFields'>) {
  if (q.status === 'VALID') return !q.isLatest ? '유효한 견적이지만 최신 견적으로 정해지지 않았어요.' : `최종 금액과 납기를 확인한 유효한 견적이에요.${q.isFirstValid ? ' 이 업체의 첫 유효 견적이에요.' : ''}`
  if (q.status === 'SUPERSEDED') return '이전 견적이에요. 비교와 ERP 전송에 쓰지 않아요.' // 늦게 온 견적도 담당자가 앞 견적을 최신으로 정하면 이전 견적이 됨
  if (q.status === 'VERSION_CONFIRM_WAIT') return '어느 견적이 최신인지 확인이 필요해요. 확인할 때까지 비교에 넣지 않아요.'
  if (q.convertStatus === 'BLOCKED') return '첨부가 막혀 견적을 읽지 않았어요.'
  if (q.status === 'EXTRACT_FAILED' || q.convertStatus === 'FAILED') return q.sourceCandidates.length ? '견적서를 읽지 못했어요. 첨부를 직접 확인해 주세요.' : '견적 내용을 읽지 못했어요. 회신 본문을 직접 확인해 주세요.'
  if (q.sourceSelectionRequired) return 'PDF가 여러 개라 어느 것이 견적서인지 정해야 읽을 수 있어요.'
  if (q.status === 'REVIEWING') return '벤핏이 견적 내용을 확인하고 있어요.'
  const missing = [...new Set(q.missingFields ?? [])].map((f) => MISSING[f] ?? f)
  return `아직 유효한 견적이 아니에요.${missing.length ? ` 확인이 필요한 항목: ${missing.join(', ')}` : ' 수량과 단위가 요청한 것과 같은지 확인해 주세요.'}`
}

// 읽은 견적만 최신순으로 보여 줌. 다시 읽다 실패한 견적은 보던 내용을 둠
export const gathered = (ids: string[], read: Quote[], now: Quote[] = []) =>
  ids.flatMap((id) => read.find((q) => q.quoteId === id) ?? now.find((q) => q.quoteId === id) ?? []).sort((a, b) => b.versionNo - a.versionNo)

export const isRead = ({ status }: Pick<Quote, 'status'>) => !['REVIEWING', 'EXTRACT_FAILED'].includes(status)
// 읽는 중이라 곧 바뀔 견적. 본문으로만 온 견적도 읽음. PDF 고르기를 기다리거나 첨부가 막힌 견적은 아님
export const isReading = (q: Pick<Quote, 'status' | 'convertStatus' | 'sourceSelectionRequired'>) => q.status === 'REVIEWING' && !q.sourceSelectionRequired && q.convertStatus !== 'BLOCKED'

export type Row = { label: string; value: string; notes: string[] }

// 견적서에 없어도 되는 값은 적혀 있지 않으면 줄을 만들지 않고, 꼭 봐야 하는 값은 확인 안 됨으로 남김
export function rowsOf(q: Quote, today: string): Row[] {
  const is = (name: string, status: string) => q.fieldStatus[name]?.status === status
  const differs = (name: string) => q.mismatches.some((m) => m.name === name)
  // 본문과 PDF가 다른 값은 어느 쪽도 고르지 않음
  const agreed = <T>(name: string, value: T) => differs(name) ? undefined : value
  const days = agreed('leadTimeDays', q.leadTimeDays)
  const date = agreed('deliveryDate', q.deliveryDate)
  const money = (name: 'finalAmount' | 'unitPrice') => { const v = agreed(name, q[name]); return v && won(v) }
  const until = agreed('validUntil', q.validUntil)
  const raw = agreed('deliveryRaw', q.deliveryRaw)
  const rows: [string, string[], string | null | undefined, boolean, (string | false | null | undefined)?][] = [
    ['품목', ['rawItemText', 'itemMatch'], agreed('rawItemText', q.rawItemText), true],
    ['수량', ['quotedQty', 'uom'], amount(agreed('quotedQty', q.quotedQty), agreed('uom', q.uom)), true],
    ['최종 금액', ['finalAmount'], money('finalAmount'), true],
    ['단가', ['unitPrice'], money('unitPrice'), false],
    ['납기', ['deliveryDate', 'leadTimeDays', 'leadTimeBasis', 'deliveryRaw'], [date && day(date), days != null && `${days}일 (${BASIS[agreed('leadTimeBasis', q.leadTimeBasis) ?? 'UNKNOWN'] ?? q.leadTimeBasis})`].filter(Boolean).join(' · '), true, raw && `원문: ${raw}`],
    ['최소 주문', ['moq'], amount(agreed('moq', q.moq), q.uom), false],
    ['가격 조건', ['priceTerms'], agreed('priceTerms', q.priceTerms), true],
    ['결제 조건', ['paymentTerms'], agreed('paymentTerms', q.paymentTerms), true],
    ['유효기한', ['validUntil'], until && day(until), false, !!until && until < today && '기한이 지났어요.'],
    ['견적번호', ['vendorQuoteNo'], agreed('vendorQuoteNo', q.vendorQuoteNo), false],
  ]
  return rows.flatMap(([label, names, value, always, extra]) => {
    const all = q.mismatches.filter((m) => names.includes(m.name))
    const unlike = all.filter((m) => m.mailValue || m.pdfValue) // 양쪽 값이 없으면 담당자가 표시한 불일치
    const prefix = (n: string) => names.length > 1 ? `${NAMES[n]}: ` : ''
    const why = (n: string) => q.fieldStatus[n]?.evidence ? ` 근거: ${q.fieldStatus[n].evidence}` : ''
    const settled = is('deliveryDate', 'BUYER_CONFIRMED') || is('leadTimeDays', 'BUYER_CONFIRMED') || (q.leadTimeDays != null && is('leadTimeBasis', 'BUYER_CONFIRMED')) // 납기는 한쪽만 확인하면 됨
    if (!value && !always && !all.length && !names.some((n) => is(n, 'UNVERIFIED'))) return []
    const at = [...new Set(names.map((n) => place(q.sourceLocations[n])).filter(Boolean))].join(', ')
    return [{ label, value: value || (unlike.length ? '본문과 PDF가 달라요' : '확인 안 됨'), notes: [
      ...unlike.flatMap((m) => [
        names.length > 1 && `${prefix(m.name)}본문과 PDF가 달라요`,
        m.mailValue && `메일 본문: ${shown(m.name, m.mailValue, q.uom)}${m.mailLocation ? ` (${spot(m.mailLocation)})` : ''}`,
        m.pdfValue && `PDF: ${shown(m.name, m.pdfValue, q.uom)}${m.pdfLocation ? ` (${spot(m.pdfLocation)})` : ''}`,
      ]),
      ...all.map((m) => !unlike.includes(m) && `${prefix(m.name)}담당자가 맞지 않는 값으로 표시했어요.${why(m.name)}`),
      ...names.map((n) => !!value && names.length > 1 && is(n, 'UNVERIFIED') && !(label === '납기' && settled) && `${prefix(n)}확인 안 됨`),
      extra,
      ...names.map((n) => is(n, 'BUYER_CONFIRMED') && `${prefix(n)}담당자가 확인한 값이에요.${why(n)}`),
      !!value && at && `위치: ${at}`,
    ].filter((n) => !!n) as string[] }]
  })
}

const LOCKED: Record<string, string> = {
  SOURCE_SELECTION_LOCKED: '최종 검토나 ERP 전송에 쓴 견적이라',
  ALREADY_SELECTED: '업체를 이미 선정한 품목이라',
  LINE_CLOSED: '끝난 업무라',
}
export const lockedOf = ({ code, message }: Pick<ApiError, 'code' | 'message'>, what: string) => LOCKED[code] ? `${LOCKED[code]} ${what} 바꿀 수 없어요.` : message

// U-127로 보낼 값. 칸을 비워 둔 채로도 쓰던 글로 남김
export type Fix = { name: string; status?: 'BUYER_CONFIRMED' | 'MISMATCH'; value: string; evidence: string }
// 첨부 없이 본문으로 온 견적은 읽지 못했어도 담당자가 본문을 보고 채울 수 있음
export const fixable = (q: Pick<Quote, 'status' | 'convertStatus' | 'sourceDocId' | 'sourceCandidates'>) =>
  isRead(q) ? q.status !== 'SUPERSEDED' : q.status === 'EXTRACT_FAILED' && !q.sourceDocId && !q.sourceCandidates.length && q.convertStatus !== 'BLOCKED'
// 기한 후 견적이 비교에 들어갔는지. 넣지 않기로 했거나 아직 정하지 않은 견적은 최신이 되지 않음
export const comparedOf = (q: Pick<Quote, 'status' | 'isLatest'>) => q.isLatest || q.status === 'VERSION_CONFIRM_WAIT'
// 최신으로 정할 수 있는 견적. 읽지 못했거나 이전 견적이 된 것은 안 됨
export const settleable = (q: Pick<Quote, 'status'>) => ['VERSION_CONFIRM_WAIT', 'VALID', 'INCOMPLETE'].includes(q.status)
// 견적서로 고를 수 있는 PDF. 읽지 못한 견적은 같은 PDF로도 다시 읽을 수 있음
export const pickableOf = (q: Pick<Quote, 'status' | 'sourceDocId' | 'sourceCandidates'>) => q.status === 'SUPERSEDED' ? [] : q.sourceCandidates.filter((c) => c.rawDocId !== q.sourceDocId || q.status === 'EXTRACT_FAILED')
const marked = (q: Pick<Quote, 'mismatches'>, { name }: Fix) => q.mismatches.some((m) => m.name === name)
// 맞지 않다고 표시하려던 항목이 이미 표시됨. 응답을 받지 못했어도 저장된 것
export const alreadyMarked = (q: Pick<Quote, 'mismatches'>, f: Fix) => f.status === 'MISMATCH' && marked(q, f)
// 확인한 값만 받음. 이미 다르다고 나온 값을 다시 표시하면 본문과 PDF의 값이 지워지고, 읽지 못한 견적은 맞지 않다고 표시할 값이 없음. 담당자가 이미 고른 답은 바꾸지 않음
export const onlyConfirm = (q: Pick<Quote, 'status' | 'mismatches'>, f: Fix) => f.status !== 'MISMATCH' && (!isRead(q) || marked(q, f))
export function lackOf(f: Fix) {
  if (!f.name) return '고칠 항목을 골라 주세요.'
  if (!f.status) return '맞는 값을 확인했는지, 맞지 않는 값인지 골라 주세요.'
  if (f.status === 'BUYER_CONFIRMED' && f.name !== 'itemMatch' && !f.value.trim()) return '확인한 값을 넣어 주세요.'
  return f.evidence.trim() ? undefined : '확인한 근거를 써 주세요.'
}
// U-074. 값이 없거나 확인되지 않은 항목. needed는 먼저 골라 둘 항목으로, 유효한 견적에 꼭 필요하거나 본문과 PDF가 다름
export function askableOf(q: Quote) {
  const missing = (q.missingFields ?? []).map((f) => f === 'delivery' ? 'deliveryDate' : f)
  const dated = !!q.deliveryDate || q.leadTimeDays != null // 납기는 납기일과 일수 가운데 하나면 됨
  return Object.keys(NAMES).flatMap((name) => {
    const needed = missing.includes(name) || q.mismatches.some((m) => m.name === name)
    const delivery = ['deliveryDate', 'leadTimeDays', 'leadTimeBasis'].includes(name)
    const empty = name !== 'itemMatch' && (q[name as keyof Quote] ?? '') === ''
    const absent = empty && name !== 'deliveryRaw' && !delivery
    const unsure = q.fieldStatus[name]?.status === 'UNVERIFIED' && !(delivery && dated && empty)
    return needed || absent || unsure ? [{ name, needed }] : []
  })
}
export const patchOf = ({ name, status, value, evidence }: Fix) => ({ fields: [{ name, status, ...(status === 'BUYER_CONFIRMED' && { value: name === 'itemMatch' || value.trim() }), evidence: evidence.trim() }] })
