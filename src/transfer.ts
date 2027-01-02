import { whenOf } from './format.ts'
import type { ApiError } from './api'
import { EXCLUDED, unsure, type Targets } from './select.ts'

// U-097
export type Receipt = { handoffReceiptId: string; rfqVendorId: string; vendorName: string | null; status: string; receiptNo?: string | null; revision?: number | null; rejectReason?: string | null; matched?: boolean | null; lastCheckedAt?: string | null }
export type Transfer = { draftId: string; status: string; approvedAt?: string | null; completedAt?: string | null; receipts: Receipt[]; excluded: { rfqVendorId: string; vendorName: string; reason: string }[] }

// 백엔드가 전송 직전에 막은 것. ERP가 거절한 것이 아님
const NOT_SENT: Record<string, string> = {
  BUYER_HOLD: '보류 중인 업무',
  LINE_CLOSED: '끝난 업무',
  PAYLOAD_HASH_MISMATCH: '승인한 내용과 보낼 내용이 다름',
  QUOTE_VERSION_CHANGED: '승인한 뒤 견적이 바뀜',
  REVIEW_VERSION_STALE: '앞서 접수된 내용이 바뀜',
  UNRESOLVED_RECEIPT_EXISTS: '앞서 보낸 견적의 접수 여부를 아직 모름',
  ALREADY_RECEIVED_SAME_QUOTE: '같은 견적이 이미 접수됨',
}

// 고객사 ERP가 거절한 코드와 전송이 실패한 코드. 백엔드가 받은 그대로 줌
const REASON: Record<string, string> = {
  ...EXCLUDED,
  REQUEST_NOT_APPROVED: 'ERP에서 승인되지 않은 구매요청',
  PR_NOT_APPROVED: 'ERP에서 승인되지 않은 구매요청',
  REQUEST_CLOSED: 'ERP에서 종결된 구매요청',
  PR_ITEM_DELETED: 'ERP에서 삭제된 품목',
  REQUEST_LINE_NOT_FOUND: 'ERP의 구매요청에 없는 품목',
  QUOTE_LINE_NOT_FOUND: 'ERP의 견적요청에 없는 품목',
  RFQ_ITEM_MISMATCH: 'ERP의 견적요청과 품목이 다름',
  QUOTE_CLOSED: 'ERP에서 견적을 마감함',
  QUOTE_EXISTS: 'ERP에 이미 등록된 견적이 있음',
  STALE_REVISION: 'ERP의 견적이 그사이 바뀜',
  QUOTE_VERSION_CONFLICT: 'ERP의 견적이 그사이 바뀜',
  QUOTE_INVALID: '견적 내용이 ERP 기준에 맞지 않음',
  QUOTE_REJECTED: '견적 내용이 ERP 기준에 맞지 않음',
  VALIDATION_FAILED: '견적 내용이 ERP 형식에 맞지 않음',
  ERP_FORBIDDEN: 'ERP 권한이 없음',
  AUTH_REQUIRED: 'ERP 로그인이 끝남',
  ERP_UNAVAILABLE: 'ERP에 연결하지 못함',
  BATCH_DEADLINE_EXCEEDED: '제한 시간 안에 보내지 못함',
}

// 접수를 확인하지 못한 것을 접수나 거절로 단정하지 않음
export function receiptOf({ status, receiptNo, revision, rejectReason, matched }: Receipt) {
  if (status === 'RECEIVED') return [
    matched === false ? 'ERP가 보낸 내용과 다르게 접수했어요' : matched ? 'ERP가 접수했어요' : 'ERP가 접수했지만 보낸 내용과 같은지는 확인하지 못했어요',
    receiptNo ? `접수번호 ${receiptNo}` : '접수번호는 확인하지 못했어요',
    revision != null && `ERP 견적 ${revision}판`,
  ].filter(Boolean).join(' · ')
  const why = rejectReason && (NOT_SENT[rejectReason] ?? REASON[rejectReason] ?? `사유 코드 ${rejectReason}`)
  if (status === 'REJECTED') return `${rejectReason && NOT_SENT[rejectReason] ? 'ERP로 보내지 않았어요' : 'ERP가 거절했어요'}${why ? ` · ${why}` : ''}`
  if (status === 'FAILED') return rejectReason === 'MANUAL_CONFIRMED_NOT_RECEIVED' ? '담당자가 ERP에 접수되지 않은 것을 확인했어요' : `ERP에 접수되지 않았어요${why ? ` · ${why}` : ''}`
  if (status === 'PENDING') return 'ERP의 답을 기다리고 있어요'
  return 'ERP에 접수됐는지 확인하지 못했어요'
}

// U-098로 다시 물어볼 것이 남음
export const openOf = ({ receipts }: Pick<Transfer, 'receipts'>) => receipts.some((r) => r.status === 'UNKNOWN' || r.status === 'PENDING' || (r.status === 'RECEIVED' && r.matched == null))

const STATE: Record<string, string> = {
  APPROVAL_WAIT: '아직 승인하지 않은 전송이에요.',
  EXECUTING: '보낸 견적의 접수 여부를 아직 확인하지 못했어요.',
  PARTIAL: '접수됐는지나 접수된 내용이 맞는지 아직 확인하지 못한 견적이 있어요.',
  CORRECTION_WAIT: '접수되지 않았거나 보낸 내용과 다르게 접수된 견적이 있어요.',
  REPLY_REVIEW_WAIT: '보낸 견적이 모두 접수됐어요. 그사이 업체가 새로 보낸 회신은 확인이 필요해요.',
  DONE: '보낸 견적이 모두 접수됐어요.',
  CLOSED: 'ERP로 보낸 견적이 없어요.',
}
// 접수되지 않은 업체를 빼고 다음 상태로 넘어온 전송
const LEFT: Record<string, string> = {
  REPLY_REVIEW_WAIT: '보내지 않기로 한 견적을 빼고 모두 접수됐어요. 그사이 업체가 새로 보낸 회신은 확인이 필요해요.',
  DONE: '보내지 않기로 한 견적을 빼고 모두 접수됐어요.',
  CLOSED: '접수되지 않은 견적을 더 보내지 않고 끝낸 전송이에요.',
}
export const stateOf = ({ status, completedAt, receipts }: Pick<Transfer, 'status' | 'completedAt' | 'receipts'>) => `${(receipts.some((r) => r.status !== 'RECEIVED') && LEFT[status]) || (STATE[status] ?? status)}${completedAt ? ` (${whenOf(completedAt)})` : ''}`

export const recheckedOf = (t: Transfer) => openOf(t) ? 'ERP에 다시 확인했지만 아직 결과를 알 수 없는 견적이 있어요. 견적을 다시 보내지는 않았어요.' : 'ERP에 다시 확인했어요.'
export const uncheckedOf = (e: Pick<ApiError, 'code' | 'message'>) => e.code === 'NETWORK' ? e.message : `접수 결과를 다시 확인하지 못했어요. ${e.message}`

export type Checked = { received?: boolean; receiptNo: string; same: boolean; note: string }
export const missingOf = (c: Checked) =>
  c.received === undefined ? 'ERP에 접수됐는지 골라 주세요.'
    : c.received && !c.receiptNo.trim() ? '접수번호를 넣어 주세요.'
      : c.received && !c.same ? '접수된 내용이 승인한 견적과 같은지 확인해 주세요. 다르면 여기서 정할 수 없어요.'
        : c.note.trim().length < 10 ? '확인한 근거를 10자 이상 써 주세요.' : undefined

// 고른 쪽의 값만 보냄. 접수되지 않은 것으로 정할 때 접수번호가 있으면 서버가 거절함
export const resolutionOf = (c: Checked) => ({
  resolution: c.received ? 'CONFIRMED_RECEIVED' : 'CONFIRMED_NOT_RECEIVED',
  ...(c.received && { receiptNo: c.receiptNo.trim(), contentConfirmed: c.same }),
  evidenceNote: c.note.trim(),
})

// 접수된 것으로 정했어도 ERP가 답하면 ERP의 접수번호와 대조 결과가 저장됨
export const settledOf = ({ receiptStatus, matched, erpLookupStatus }: { receiptStatus: string; matched?: boolean | null; erpLookupStatus: string }) =>
  receiptStatus !== 'RECEIVED' ? '접수되지 않은 것으로 정했어요.'
    : erpLookupStatus !== 'RECEIVED' ? '접수된 것으로 정했어요.'
      : matched === false ? 'ERP가 보낸 내용과 다르게 접수한 것이 확인돼서 그 결과로 저장했어요.' : 'ERP에서도 접수가 확인돼서 ERP의 접수번호로 저장했어요.'

export const unsettledOf = (e: Pick<ApiError, 'code' | 'message'>) => unsure(e) ? '저장됐는지 확인하지 못했어요. 지금 표시된 결과를 확인해 주세요.'
  : e.code === 'ALREADY_COMPLETED' ? 'ERP에 이미 결과가 있거나 결과가 정해진 견적이라 저장하지 않았어요. 아직 결과가 보이지 않으면 "ERP에 다시 확인"을 눌러 주세요.'
    : e.code === 'ERP_UNAVAILABLE' ? 'ERP에서 접수 여부를 확인하지 못해 저장하지 않았어요. 잠시 뒤 다시 시도해 주세요.' : e.message

// 뺄 업체는 매번 모두 보내야 함. 아는 코드로 빠진 업체만 백엔드가 뺀 것으로 봄. 모르는 이유는 담당자가 뺀 것으로 봐야 몰래 다시 나가지 않음
export const keptOut = (t: Pick<Targets, 'excluded'>) => t.excluded.filter((e) => !(e.reason in REASON)).map(({ rfqVendorId, reason }) => ({ rfqVendorId, reason }))

const RESENT: Record<string, string> = {
  DONE: '보낸 견적을 ERP가 접수했어요.',
  CORRECTION_WAIT: '접수되지 않았거나 다르게 접수된 견적이 있어요.',
  REPLY_REVIEW_WAIT: '보낸 견적을 ERP가 접수했어요. 그사이 업체가 새로 보낸 회신은 확인이 필요해요.',
}
export const resentOf = (status: string) => RESENT[status] ?? '전송을 승인했어요. ERP가 접수했는지는 아직 확인하지 못했어요.'

const UNSENT: Record<string, string> = {
  VERSION_MISMATCH: '그사이 견적이나 보낼 목록이 바뀌어 처리하지 않았어요. 목록을 처음부터 다시 준비해 주세요.',
  REVIEW_VERSION_STALE: '앞서 접수된 내용이 바뀌어 처리하지 않았어요. 목록을 처음부터 다시 준비해 주세요.',
  ALREADY_COMPLETED: '이미 ERP에 접수된 견적이 있거나 끝난 전송이라 처리하지 않았어요. 지금 표시된 결과를 확인해 주세요.',
  TRANSFER_IN_PROGRESS: '결과를 확인하지 못한 견적이 있거나 전송하는 중이라 처리하지 않았어요. 접수 결과를 먼저 확인해 주세요.',
  BUYER_HOLD: '보류 중인 업무라 처리하지 않았어요. 재개한 뒤 다시 시도해 주세요.',
  ERP_NOT_READY: 'ERP가 지금 견적을 받을 수 없는 상태라 보내지 않았어요.',
}
export const unsentOf = (e: Pick<ApiError, 'code' | 'message'>) => unsure(e)
  ? '처리됐는지 확인하지 못했어요. 지금 표시된 결과를 확인해 주세요.' : UNSENT[e.code] ?? e.message

// ERP 거래처가 아니라서 빠졌고 아직 접수되지 않은 업체(U-130). 새 전송부터 봐서 나중에 다른 이유로 빠진 업체도 남김
export const addableOf = (list: Pick<Transfer, 'excluded' | 'receipts'>[]) => {
  const done = new Set(list.flatMap((t) => t.receipts.filter((r) => r.status === 'RECEIVED').map((r) => r.rfqVendorId)))
  const out = list.flatMap((t) => t.excluded).filter((e) => e.reason === 'ERP_UNREGISTERED' && !done.has(e.rfqVendorId))
  return [...new Map(out.map((e) => [e.rfqVendorId, e])).values()]
}

const UNADDED: Record<string, string> = {
  VENDOR_NOT_REGISTERED: 'ERP 거래처로 등록된 것을 확인하지 못해 목록을 만들지 않았어요. 이미 등록했으면 첫 화면의 "확인할 ERP 대응"에 이 업체가 있는지 봐 주세요.',
  ALREADY_COMPLETED: '이미 ERP에 접수된 업체라 목록을 만들지 않았어요.',
  NO_VALID_QUOTE: '보낼 수 있는 최신 견적이 없거나 보내지 않기로 한 견적이라 목록을 만들지 않았어요. 회신의 견적 내용이나 "전송이 끝난 뒤에 온 견적"을 확인해 주세요.',
  TRANSFER_IN_PROGRESS: '끝나지 않은 전송이 있어 목록을 만들지 않았어요.',
  ERP_NOT_READY: 'ERP가 지금 이 견적을 받을 수 없는 상태라 목록을 만들지 않았어요.',
  ERP_UNAVAILABLE: 'ERP에 연결하지 못해 목록을 만들지 않았어요. 잠시 뒤 다시 시도해 주세요.',
  LINE_CLOSED: '끝난 업무라 목록을 만들지 않았어요.',
}
export const unaddedOf = (e: Pick<ApiError, 'code' | 'message'>) => unsure(e)
  ? '목록을 만들었는지 확인하지 못했어요. 지금 표시된 결과를 확인해 주세요. 다시 눌러도 목록이 두 개 생기지 않아요.' : UNADDED[e.code] ?? e.message
