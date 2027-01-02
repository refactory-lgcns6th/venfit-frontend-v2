import type { ApiError } from './api'
import { day, won } from './quote.ts'
import type { Rfq } from './rfq'
import type { Stuck } from './useTask'

type Values = { targetAmount?: string | null; targetDeliveryDate?: string | null; targetLeadDays?: number | null }
// U-136의 목표 한 판. 최신 판부터 옴
export type Target = Values & {
  draftVersionId: string
  versionNo: number
  payloadHash: string
  isFallbackModel: boolean
  fallbackAckAt?: string | null
  status: string
  proposed: Values
  edited?: Values | null
  basis: { type: string; value: string; source: string }[]
  missingInputs: string[]
  approvedAt?: string | null
}
export type Targets = { rfqVendorId: string; vendorName: string; versions: Target[] }

const BASIS: Record<string, string> = { MIN_QUOTE: '최저 견적', AVG_QUOTE: '평균 견적', PAST_PRICE: '과거 단가', LEAD_TIME: '가장 빠른 입고' }

const amountOf = (v?: Values | null) => v?.targetAmount ? won(v.targetAmount) : ''
const dueOf = (v?: Values | null) => [v?.targetDeliveryDate && day(v.targetDeliveryDate), v?.targetLeadDays != null && `${v.targetLeadDays}일 안에`].filter(Boolean).join(' · ')
export const goalOf = (v: Values) => [amountOf(v) || '금액 없음', dueOf(v) || '납기 없음'].join(' · ')

// 협상을 시작할 때 만들어 두는 빈 판은 정했던 목표가 아니라 뺌
export const olderOf = (versions: Target[] = []) => versions.slice(1).filter((t) => t.targetAmount || dueOf(t))

// 지금 목표와 함께 AI가 제안한 값과 담당자가 고친 값을 나눠 보임
export const rowsOf = (t: Values & Pick<Target, 'proposed' | 'edited'>) => [
  { label: '목표 금액', now: amountOf(t) || '정하지 않음', proposed: amountOf(t.proposed) || '제안 없음', edited: amountOf(t.edited) },
  { label: '목표 납기', now: dueOf(t) || '정하지 않음', proposed: dueOf(t.proposed) || '제안 없음', edited: dueOf(t.edited) },
]
export const proposedOf = ({ proposed }: Pick<Target, 'proposed'>) => !!amountOf(proposed) || !!dueOf(proposed)

export const basisOf = ({ basis }: Pick<Target, 'basis'>) => basis.map(({ type, value, source }) => ({
  label: BASIS[type] ?? '참고',
  value: type === 'LEAD_TIME' ? day(value) : won(value),
  source: source.startsWith('QUOTE_COMPARISON') ? '견적 비교표' : source === 'ERP_TRANSACTION' ? 'ERP 거래 이력' : source,
}))

export function standingOf(t: Pick<Target, 'status' | 'missingInputs' | 'isFallbackModel' | 'fallbackAckAt'>, negotiating: boolean) {
  if (!negotiating) return '협상이 끝난 목표예요.'
  if (t.status === 'DONE') return '승인한 목표예요.'
  const lack = [t.missingInputs.includes('targetAmount') && '목표 금액', t.missingInputs.some((m) => m !== 'targetAmount') && '목표 납기'].filter(Boolean)
  if (lack.length) return `아직 승인할 수 없어요. 빠진 항목: ${lack.join(', ')}`
  return needsAck(t) ? '대체 모델이 제안한 목표예요. 내용을 확인한 뒤에 승인할 수 있어요.' : '승인을 기다리고 있어요.'
}
export const needsAck = (t: Pick<Target, 'isFallbackModel' | 'fallbackAckAt'>) => t.isFallbackModel && !t.fallbackAckAt

type Typed = { amount: string; date: string; days: string }
// 고치는 중인 값. base와 was는 고치기 시작한 판과 그 값, sent는 보냈는데 저장됐는지 모르는 것
export type Edit = Typed & { base: string; was: Typed; sent?: true }
const typedOf = (t: Target): Typed => ({ amount: t.targetAmount ? String(Number(t.targetAmount)) : '', date: t.targetDeliveryDate ?? '', days: t.targetLeadDays != null ? String(t.targetLeadDays) : '' })
export const editOf = (t: Target): Edit => ({ base: t.draftVersionId, ...typedOf(t), was: typedOf(t) })
// 고치는 동안 목표가 바뀌었으면 손대지 않은 칸만 새 값으로 바꿈
export function rebased(e: Edit, t: Target): Edit {
  const now = typedOf(t)
  const keep = (key: keyof Typed) => e[key] === e.was[key] ? now[key] : e[key]
  return { ...e, amount: keep('amount'), date: keep('date'), days: keep('days'), was: now }
}

// 바꾼 값만 보냄. 보내지 않은 값은 서버가 앞 판의 값을 이어 씀
export function changesOf(t: Target, e: Typed) {
  const now = typedOf(t)
  const amount = e.amount.replaceAll(',', '').trim()
  return {
    ...(amount && amount !== now.amount && { targetAmount: amount }),
    ...(e.date && e.date !== now.date && { targetDeliveryDate: e.date }),
    ...(e.days && e.days !== now.days && { targetLeadDays: Number(e.days) }),
  }
}

export type Vendor = { rfqVendorId: string; name: string; negotiating: boolean; mail?: string /* 마지막 협상 메일의 상태 */ }
export const vendorsOf = (rfq?: Rfq | null) => (rfq?.vendors ?? []).map((v): Vendor => ({ rfqVendorId: v.rfqVendorId, name: v.vendorName ?? '업체명 없음', negotiating: v.status === 'NEGOTIATING', mail: v.drafts.findLast((d) => d.kind === 'NEGOTIATION_MAIL' && d.status !== 'SUPERSEDED')?.status }))

// 승인한 목표로 쓴 협상 메일(U-078). 목표를 고치면 보내지 않은 초안은 서버가 닫음
export function mailOf(status?: string): { text?: string; make?: string } {
  if (!status || status === 'CLOSED') return { make: '협상 메일 초안 만들기' }
  if (status === 'WRITING') return { text: '거절했거나 다 쓰지 못한 협상 메일 초안이 있어요. 대화에서 확인하거나 새로 만들 수 있어요.', make: '협상 메일 초안 다시 만들기' }
  if (status === 'DONE') return { text: '협상 메일을 보냈어요.', make: '협상 메일 한 번 더 쓰기' }
  return { text: status === 'EXECUTING' ? '협상 메일의 발송 결과를 확인하고 있어요.' : '협상 메일 초안이 있어요. 대화에서 확인하고 승인해야 나가요.' }
}

// 업체 상태(U-022)를 다시 읽는 중이거나 읽지 못하면 협상 중인지 모름
export type Sync = 'reading' | 'failed' | 'done'

const REFUSED: Record<string, string> = {
  NO_VALID_QUOTE: '고른 업체 중에 유효한 최신 견적이 없는 곳이 있어 협상을 시작하지 않았어요. 비교표를 다시 계산해 주세요.',
  REVIEW_VERSION_STALE: '그사이 견적이 바뀌어 협상을 시작하지 않았어요. 비교표를 다시 계산해 주세요.',
  ALREADY_SELECTED: '업체를 이미 선정한 품목이라 협상할 수 없어요.',
  LINE_CLOSED: '끝난 업무라 협상할 수 없어요.',
  SUPERSEDED: '그사이 목표가 바뀌었거나 협상이 끝났어요. 지금 표시된 내용을 확인해 주세요.',
  SEND_IN_PROGRESS: '보내는 중이거나 발송 결과를 확인하고 있는 메일이 있어요. 결과를 확인한 뒤에 다시 해 주세요.',
}
export const refusedOf = ({ code, message }: Pick<ApiError, 'code' | 'message'>) => REFUSED[code] ?? message
// 시간 초과는 ApiError가 아니라 code가 문자열이 아님
export const rejectedOf = ({ code, message }: Pick<ApiError, 'message'> & { code: unknown }): Stuck =>
  typeof code !== 'string' || code === 'NETWORK' || code === 'UNKNOWN' ? { text: '협상 요청이 전해졌는지 확인하지 못했어요.', lost: true, recheck: true } : { text: refusedOf({ code, message }) }
