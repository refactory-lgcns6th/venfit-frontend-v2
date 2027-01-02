import type { ApiError } from './api'
import { STATUS as MAIL_STATUS } from './mail.ts'
import { receivedOf } from './reply.ts'
import type { Stuck } from './useTask'

// U-022의 rfq. 형식은 U-051과 같음
export type Rfq = {
  rfqId: string
  replyDeadline: string | null
  conditions: { deliveryPlace?: string | null; paymentTerms?: string | null } | null
  vendors: { rfqVendorId: string; vendorId: number; vendorName: string | null; status: string; replyDeadline?: string | null; needsBuyerReply?: boolean; drafts: { draftId: string; kind: string; status: string; sentAt?: string | null }[] }[]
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
  const followUp = (kind: string) => { // 보낸 견적요청에 이어서 쓴 마지막 메일
    const mail = lastOf(kind)
    return mail && { draftId: mail.draftId, open: !['DONE', 'CLOSED'].includes(mail.status), unsent: !['EXECUTING', 'DONE', 'CLOSED'].includes(mail.status), ...(mail.status === 'WRITING' && { writing: true }) }
  }
  const removable = v.status === 'DRAFT_APPROVAL_WAIT'
  return {
    vendorId: v.vendorId,
    name: v.vendorName ?? '업체명 없음',
    removable, // 보내기 전에만 뺄 수 있음
    draftId: draft?.draftId,
    open: removable || v.status === 'SEND_HOLD' || v.status === 'SEND_RESULT_WAIT', // 메일에 담당자가 할 일이 남음
    text: removable && draft?.status === 'WRITING' ? '초안 수정 필요' : STATUS[v.status] ?? '진행 중', // 메일을 거절해도 업체 상태는 그대로임
    ask: followUp('REINQUIRY_MAIL'),
    nego: followUp('NEGOTIATION_MAIL'),
    negotiating: v.status === 'NEGOTIATING',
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

// U-078
const NEGO_REFUSED: Record<string, string> = {
  TARGET_NOT_APPROVED: '협상 목표가 바뀌었거나 협상이 끝나서 초안을 만들지 않았어요. 지금 협상 목표를 확인해 주세요.',
  SEND_LIMIT_REACHED: '이 업체에 협상 메일을 보낼 수 있는 횟수를 모두 썼어요.',
  ALREADY_SENT: '이 업체에 보낸 협상 메일의 발송 결과를 확인하고 있어요. 확인된 뒤에 다시 만들어 주세요.',
  ALREADY_SELECTED: '이미 업체를 선정한 품목이라 협상 메일을 만들 수 없어요.',
  LINE_CLOSED: '끝난 업무라 협상 메일을 만들 수 없어요.',
}
export const negoRefusedOf = (e: Refused) => refusal(NEGO_REFUSED, e)

// U-063. 메일을 보냈고 끝나지 않은 업체만 기한을 늘릴 수 있음
export const extendable = (rfq?: Rfq | null, now = new Date()) => (rfq?.vendors ?? []).filter((v) => v.status !== 'ENDED' && v.status !== 'REMOVED' && v.drafts.some((d) => d.kind === 'RFQ_MAIL' && d.sentAt)).map((v) => {
  const late = !!v.replyDeadline && new Date(v.replyDeadline) <= now
  return {
    rfqVendorId: v.rfqVendorId, name: v.vendorName ?? '업체명 없음', deadline: v.replyDeadline ?? undefined,
    text: `${STATUS[v.status] ?? '진행 중'} · ${v.replyDeadline ? `${receivedOf(v.replyDeadline)}까지${late ? ' · 기한 지남' : ''}` : '회신 기한 없음'}`,
    overdue: late && ['NO_REPLY', 'DEADLINE_DECISION_WAIT'].includes(v.status), // 회신 대기·확인 대기는 미회신으로 확정하지 않음
  }
})
export const extended = (rfq: Rfq, { ids, to }: { ids: string[]; to: string }) => ids.every((id) => Date.parse(rfq.vendors.find((v) => v.rfqVendorId === id)?.replyDeadline ?? '') >= Date.parse(to))

// 견적서를 받은 업체가 있어야 받은 견적으로 진행할 수 있음
export const quotedAny = (rfq: Rfq) => rfq.vendors.some((v) => ['QUOTE_REVIEW', 'NEGOTIATING', 'QUOTED'].includes(v.status))

// 새 기한은 지금과 고른 업체의 기한보다 모두 뒤여야 함
export function earliestDay(deadlines: (string | undefined)[], now = new Date()) {
  const last = Math.max(now.getTime(), ...deadlines.map((d) => d ? Date.parse(d) : 0))
  const day = dateOf(new Date(last))
  return Date.parse(endOf(day)) > last ? day : dateOf(new Date(last + 86400_000))
}

// U-125. 견적요청을 보낸 업체와 그 업체의 통지 메일. 쓰다 멈췄거나 거절한 초안은 다시 만들 수 있음
export const noticesOf = (rfq?: Rfq | null) => (rfq?.vendors ?? []).filter((v) => v.drafts.some((d) => d.kind === 'RFQ_MAIL' && d.sentAt)).map((v) => {
  const draft = v.drafts.findLast((d) => d.kind === 'NOTICE_MAIL' && d.status !== 'CLOSED' && d.status !== 'SUPERSEDED')
  return {
    rfqVendorId: v.rfqVendorId,
    name: v.vendorName ?? '업체명 없음',
    draftId: draft?.draftId,
    pickable: !draft || draft.status === 'WRITING',
    open: !!draft && draft.status !== 'DONE', // 메일에 담당자가 할 일이 남음
    unsent: !!draft && !['WRITING', 'EXECUTING', 'DONE'].includes(draft.status),
    text: !draft ? '초안 없음' : draft.status === 'WRITING' ? '초안 미완성' : MAIL_STATUS[draft.status] ?? '확인 안 됨',
  }
})
const NOTICE_REFUSED: Record<string, string> = {
  VENDOR_NOT_ELIGIBLE: '고른 업체 중에 견적요청을 보내지 않은 곳이 있어 초안을 만들지 않았어요.',
  ALREADY_SENT: '고른 업체 중에 통지 메일의 발송 결과를 확인하고 있는 곳이 있어 초안을 만들지 않았어요.',
}
export const noticeRefusedOf = (e: Refused) => refusal(NOTICE_REFUSED, e)
export type Noticed = { ids: string[]; seen?: true; out?: true } // 초안을 만든 업체. 그 뒤의 상태를 읽어 봤으면 seen, 그 초안이 모두 나온 것을 봤으면 out
export const noticeSeen = (made: Noticed, now: ReturnType<typeof noticesOf>): Noticed => ({ ...made, seen: true, ...(made.out || made.ids.every((id) => now.some((v) => v.rfqVendorId === id && !v.pickable))) && { out: true } })
export const noticeWriting = (made?: Noticed) => made && !made.seen ? made.ids : [] // 처음 읽을 때까지만 쓰는 중으로 봄. 한 곳이 늦게 나와도 다른 업체의 메일을 가리지 않게 함
// 초안을 만든 뒤의 안내. 보냈거나 거절한 업체는 세지 않음
export function noticeNoteOf({ ids, out }: Noticed, now: ReturnType<typeof noticesOf>, unread: boolean): Note | undefined {
  if (!out) return { text: unread ? '통지 메일 초안을 만들었는데 불러오지 못했어요.' : '만든 통지 메일 초안이 아직 나오지 않았어요.', again: true }
  const left = now.filter((v) => v.unsent && ids.includes(v.rfqVendorId)).length
  return left ? { text: `${left}곳의 통지 메일 초안을 만들었어요. 대화에서 확인하고 승인하기 전에는 메일이 나가지 않아요.` } : undefined
}

export type FollowUp = '재문의' | '협상'
export type Ask = { rfqVendorId: string; before?: string; seen?: true; out?: true; target?: string } // target은 협상 메일을 요청한 목표의 판. before는 요청할 때 이미 보낸 같은 종류의 메일. 초안을 쓴 뒤의 상태를 읽었으면 seen, 그 초안이 나온 것을 봤으면 out
export type Note = { text: string; error?: true; again?: true }
type Last = { draftId: string; unsent: boolean; writing?: boolean } // 거절한 초안도 writing임
const isNew = (made: Ask, now?: Last) => !!now && !now.writing && (now.draftId !== made.before || now.unsent)
export const seenIn = (rfq: Rfq | null, key: 'ask' | 'nego', made: Ask): Ask => ({ ...made, seen: true, ...(made.out || isNew(made, underway(rfq).find((v) => v.rfqVendorId === made.rfqVendorId)?.[key])) && { out: true } })
// 업체의 재문의나 협상 메일 초안을 요청한 뒤의 안내. 보내지 못한 메일은 같은 초안을 고쳐 써서 번호가 그대로임. made는 초안을 다 쓴 요청이고 now는 조회한 마지막 메일
export function askNoteOf({ running, stuck, made, held, unread }: { running: boolean; stuck?: Stuck; made?: Ask; held: boolean; unread?: boolean /* 업체의 상태를 읽지 못함 */ }, now?: Last, what: FollowUp = '재문의'): Note | undefined {
  if (stuck && !(held && stuck.paused)) return { text: stuck.text, error: true, again: stuck.recheck }
  if (running) return { text: held ? `보류 중이에요. 재개하면 ${what} 메일 초안을 써요.` : `${what} 메일 초안을 쓰고 있어요.`, again: stuck?.recheck }
  if (!made) return
  if (!isNew(made, now)) return made.out ? undefined : { text: unread ? `${what} 메일 초안을 만들었는데 불러오지 못했어요.` : `만든 ${what} 초안이 아직 나오지 않았어요.`, again: true } // 나왔다가 거절했거나 닫힌 초안은 기다리지 않음
  return now!.unsent ? { text: `${what} 메일 초안을 만들었어요. 대화에서 확인하고 승인하기 전에는 메일이 나가지 않아요.` } : undefined
}

// 재문의나 협상 메일 초안을 쓰는 작업 하나. of는 안내할 업체, writing은 지금 쓰는 업체
export function jobOf({ task, stuck, made, held, unread }: { task?: { about: Ask }; stuck?: Stuck & { about: Ask }; made?: Ask; held: boolean; unread?: boolean }, vendors: ReturnType<typeof underway>, what: FollowUp) {
  const writing = task?.about ?? (made?.seen ? undefined : made) // 결과를 읽을 때까지 쓰는 중으로 봄
  const about = writing ?? stuck?.about ?? made
  const v = vendors.find((v) => v.rfqVendorId === about?.rfqVendorId && (what === '재문의' || v.negotiating)) // 끝난 협상의 일은 알리지 않음
  return { what, writing: writing?.rfqVendorId, of: v?.rfqVendorId, target: stuck?.refused ? undefined : about?.target, name: v?.name, note: v && askNoteOf({ running: !!writing, stuck, made, held, unread }, what === '재문의' ? v.ask : v.nego, what) }
}

// 승인한 협상 목표가 아니라서 보내지 못하고 닫힌 협상 메일. over는 그 협상이 끝난 것을 봄
export type Dropped = { draftId: string; text: string; over?: true }
// 업체마다 알릴 까닭. 협상을 다시 시작했으면 지우고, 그 메일의 카드가 남아 있으면 카드에서 알림
export const droppedOf = (drops: Map<string, Dropped>, vendors: Pick<ReturnType<typeof underway>[number], 'rfqVendorId' | 'name' | 'negotiating' | 'nego'>[]) => vendors.flatMap((v) => {
  const d = drops.get(v.rfqVendorId)
  if (d?.over && v.negotiating) drops.delete(v.rfqVendorId)
  else if (d && !v.negotiating) d.over = true
  return d && drops.has(v.rfqVendorId) && v.nego?.draftId !== d.draftId ? [{ rfqVendorId: v.rfqVendorId, name: v.name, text: d.text }] : []
})
