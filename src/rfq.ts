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
  // 뺐다가 다시 고르면 닫힌 초안이 함께 옴. 끝난 업무에서는 닫힌 메일도 결과를 볼 수 있게 함
  const lastOf = (kind: string) => {
    const mails = v.drafts.filter((d) => d.kind === kind && d.status !== 'SUPERSEDED')
    return mails.findLast((d) => d.status !== 'CLOSED') ?? (v.status === 'ENDED' ? mails.at(-1) : undefined)
  }
  const draft = lastOf('RFQ_MAIL')
  const ask = lastOf('REINQUIRY_MAIL')
  const removable = v.status === 'DRAFT_APPROVAL_WAIT'
  return {
    vendorId: v.vendorId,
    name: v.vendorName ?? '업체명 없음',
    removable, // 보내기 전에만 뺄 수 있음
    draftId: draft?.draftId,
    open: removable || v.status === 'SEND_HOLD' || v.status === 'SEND_RESULT_WAIT', // 메일에 담당자가 할 일이 남음
    text: removable && draft?.status === 'WRITING' ? '초안 수정 필요' : STATUS[v.status] ?? '진행 중', // 메일을 거절해도 업체 상태는 그대로임
    ask: ask && { draftId: ask.draftId, open: !['DONE', 'CLOSED'].includes(ask.status), unsent: !['EXECUTING', 'DONE', 'CLOSED'].includes(ask.status) }, // 마지막 재문의 메일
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

// U-074
const ASK_REFUSED: Record<string, string> = {
  SEND_LIMIT_REACHED: '이 업체에 재문의 메일을 보낼 수 있는 횟수를 모두 썼어요.',
  ALREADY_SENT: '이 업체에 보낸 재문의 메일의 발송 결과를 확인하고 있어요. 확인된 뒤에 다시 만들어 주세요.',
  VENDOR_NOT_ELIGIBLE: '회신을 받은 업체에만 다시 물어볼 수 있어요.',
  ALREADY_SELECTED: '이미 업체를 선정한 품목이라 다시 물어볼 수 없어요.',
  LINE_CLOSED: '끝난 업무라 다시 물어볼 수 없어요.',
}
export const askRefusedOf = (e: Refused) => refusal(ASK_REFUSED, e)

export type Ask = { rfqVendorId: string; before?: string; seen?: true } // before는 요청할 때 이미 보낸 재문의 메일. 초안을 쓴 뒤의 상태를 읽었으면 seen
export type Note = { text: string; error?: true; again?: true }
// 업체의 재문의 초안을 요청한 뒤의 안내. 보내지 못한 메일은 같은 초안을 고쳐 써서 번호가 그대로임. made는 초안을 다 쓴 요청이고 now는 조회한 마지막 메일
export function askNoteOf({ running, stuck, made, held }: { running: boolean; stuck?: Stuck; made?: Ask; held: boolean }, now?: { draftId: string; unsent: boolean }): Note | undefined {
  if (stuck && !(held && stuck.paused)) return { text: stuck.text, error: true, again: stuck.recheck }
  if (running) return { text: held ? '보류 중이에요. 재개하면 재문의 메일 초안을 써요.' : '재문의 메일 초안을 쓰고 있어요.', again: stuck?.recheck }
  if (!made) return
  if (!now || (now.draftId === made.before && !now.unsent)) return { text: '만든 재문의 초안이 아직 나오지 않았어요.', again: true }
  return now.unsent ? { text: '재문의 메일 초안을 만들었어요. 대화에서 확인하고 승인하기 전에는 메일이 나가지 않아요.' } : undefined
}
