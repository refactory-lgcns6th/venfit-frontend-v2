import type { ApiError } from './api'
import type { Stuck } from './useTask'

// U-022의 rfq. 형식은 U-051과 같음
export type Rfq = {
  rfqId: string
  replyDeadline: string | null
  conditions: { deliveryPlace?: string | null; paymentTerms?: string | null } | null
  vendors: { rfqVendorId: string; vendorId: number; vendorName: string | null; status: string; needsBuyerReply?: boolean; drafts: { draftId: string; kind: string; status: string; sentAt?: string | null }[] }[]
}

export const STATUS: Record<string, string> = {
  DRAFT_APPROVAL_WAIT: '초안 승인 대기', SEND_HOLD: '발송 보류', SEND_RESULT_WAIT: '발송 결과 대기', REPLY_WAIT: '회신 대기', REPLY_CHECK_WAIT: '회신 확인 대기',
  REPLIED_NO_QUOTE: '회신 있음 · 견적 대기', QUOTE_REVIEW: '견적 검토 중', NEGOTIATING: '협상 중', QUOTED: '견적 확보', NO_REPLY: '미회신', DECLINED: '견적 거절', DEADLINE_DECISION_WAIT: '마감 처리 결정 대기', ENDED: '업무 종료',
}

// 초안을 만든 뒤의 업체. 고르기만 했거나 해제한 업체는 없음
export const underway = (rfq?: Rfq | null) => (rfq?.vendors ?? []).filter((v) => v.status !== 'SELECTED' && v.status !== 'REMOVED').map((v) => {
  const mails = v.drafts.filter((d) => d.kind === 'RFQ_MAIL' && d.status !== 'SUPERSEDED')
  const draft = mails.findLast((d) => d.status !== 'CLOSED') ?? (v.status === 'ENDED' ? mails.at(-1) : undefined) // 뺐다가 다시 고르면 닫힌 초안이 함께 옴. 끝난 업무에서는 닫힌 메일도 결과를 볼 수 있게 함
  const removable = v.status === 'DRAFT_APPROVAL_WAIT'
  return {
    vendorId: v.vendorId,
    name: v.vendorName ?? '업체명 없음',
    removable, // 보내기 전에만 뺄 수 있음
    draftId: draft?.draftId,
    open: removable || v.status === 'SEND_HOLD' || v.status === 'SEND_RESULT_WAIT', // 메일에 담당자가 할 일이 남음
    text: removable && draft?.status === 'WRITING' ? '초안 수정 필요' : STATUS[v.status] ?? '진행 중', // 메일을 거절해도 업체 상태는 그대로임
    rfqVendorId: v.rfqVendorId,
    needsReply: !!v.needsBuyerReply,
    unsure: v.status === 'REPLY_CHECK_WAIT', // 회신을 조회하지 못했거나 온 회신을 아직 확인하는 중
    mailed: v.drafts.some((d) => d.kind === 'RFQ_MAIL' && !!d.sentAt) || !['DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'ENDED'].includes(v.status), // 발송 결과를 확인하지 못했어도 회신이 올 수 있음
    replied: !['DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'SEND_RESULT_WAIT', 'REPLY_WAIT', 'NO_REPLY', 'DECLINED'].includes(v.status), // 견적이 있는지는 비교표를 만들 때 서버가 확인함
  }
})

// 업체마다 그 종류의 메일 초안을 다 썼는지. 쓰는 동안에는 초안이 없거나 WRITING임
export const written = (rfq: Rfq | null, kind: string, ids: (number | string)[]) => ids.every((id) => {
  const last = rfq?.vendors.find((v) => v.vendorId === id || v.rfqVendorId === id)?.drafts.findLast((d) => d.kind === kind && d.status !== 'CLOSED' && d.status !== 'SUPERSEDED')
  return !!last && last.status !== 'WRITING'
})

// 업체의 질문에 답했다고 표시한 결과
export const repliedTo = (rfq: Rfq | null | undefined, rfqVendorId: string) => rfq && { ...rfq, vendors: rfq.vendors.map((v) => v.rfqVendorId === rfqVendorId ? { ...v, needsBuyerReply: false } : v) }

// 한 곳이라도 보냈으면 구매 조건을 바꿀 수 없음
export const sentAny = (rfq: Rfq | null) => !!rfq?.vendors.some((v) => v.drafts.some((d) => d.kind === 'RFQ_MAIL' && d.sentAt))

export type Typed = { deadline?: string; deliveryPlace?: string; paymentTerms?: string }

export const dateOf = (at: string | Date) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })

export const endOf = (date: string) => `${date}T23:59:59+09:00` // 고른 날이 끝날 때까지

// 고치지 않은 칸은 저장된 값. 초안을 다시 만들면 백엔드가 구매 조건을 통째로 바꾸므로 빈 값으로 덮어쓰지 않게 함
export function valuesOf(rfq: Rfq | null, typed: Typed, now = new Date()) {
  // 업체를 고르기만 해도 백엔드가 기본 기한을 넣음. 담당자가 정한 기한만 다시 보여 줌
  const saved = underway(rfq).length && rfq?.replyDeadline && new Date(rfq.replyDeadline) > now ? dateOf(rfq.replyDeadline) : ''
  return { deadline: typed.deadline ?? saved, deliveryPlace: typed.deliveryPlace ?? rfq?.conditions?.deliveryPlace ?? '', paymentTerms: typed.paymentTerms ?? rfq?.conditions?.paymentTerms ?? '' }
}

export function bodyOf(rfq: Rfq | null, vendorIds: number[], { deadline, deliveryPlace, paymentTerms }: Required<Typed>) {
  const conditions = { deliveryPlace: deliveryPlace.trim() || undefined, paymentTerms: paymentTerms.trim() || undefined }
  return { vendorIds, replyDeadline: endOf(deadline), ...(!sentAny(rfq) && { conditions }) }
}

const REFUSED: Record<string, string> = {
  NO_TARGET_SELECTED: '초안을 만들 업체가 없어요. 업체를 다시 골라 주세요.',
  VENDOR_NOT_ELIGIBLE: '고른 업체 중에 대상에서 빠졌거나 이미 초안이 있는 곳이 있어 초안을 만들지 않았어요. 업체별 상태를 확인해 주세요.',
  RFQ_ALREADY_SENT: '그사이 견적요청을 보내서 구매 조건을 바꿀 수 없어요. 내용을 다시 확인해 주세요.',
  LINE_CLOSED: '끝난 업무라 견적요청을 만들 수 없어요.',
}
// 시간 초과는 ApiError가 아니라 code가 문자열이 아님
type Refused = Pick<ApiError, 'message'> & { code: unknown }
const refusal = (texts: Record<string, string>, { code, message }: Refused): Stuck =>
  typeof code !== 'string' || code === 'NETWORK' || code === 'UNKNOWN' ? { text: '초안 요청이 전해졌는지 확인하지 못했어요.', lost: true, recheck: true } : { text: texts[code] ?? message }
export const rejectedOf = (e: Refused) => refusal(REFUSED, e)
