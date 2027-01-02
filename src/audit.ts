import { api, ApiError } from './api.ts'
import type { Mail } from './mail.ts'
import { momentOf } from './format.ts'
import { NAMES } from './quote.ts'
import { STATUS, type Rfq } from './rfq.ts'

// U-023. detail은 백엔드가 허용한 항목만 저장된 이름 그대로 옴
export type AuditRecord = {
  createdAt: string
  purchaseRequestLineId?: string
  kind: string
  actorKind: string
  actor: string | null
  targetType: string
  targetId: string
  toStatus?: string
  detail?: Detail
}
type Detail = {
  action?: string; decision?: string; late_decision?: string; deadline_action?: string; revoke_requested?: boolean; needs_buyer_reply?: boolean; decided_at?: string; legal_ack?: boolean; matched?: boolean; review_rating?: string; code?: string
  reason?: string; end_reason?: string; evidence_note?: string; new_deadline?: string; version_no?: number; receipt_no?: string
  vendor_id?: number; vendor_ids?: number[]; rfq_vendor_id?: string; draft_id?: string; draft_version_id?: string; quote_id?: string
  fields?: { name: string; status: string }[]
  receipts?: { rfq_vendor_id: string; receipt_no?: string }[]
}

// 읽은 기록. 최신순. 기록에 번호가 없어 첫 기록에 매긴 번호로 구분함. 앞에 새 기록이 붙어도 열어 둔 메일이 다른 기록으로 옮겨 가지 않음
export type Trail = { records: AuditRecord[]; cursor: string | null; first: number }

// 처음부터 다시 읽은 쪽(page)을 합침. 기록은 늘기만 하므로 새 기록만 앞에 붙이고 읽어 둔 이전 기록은 남김
export function withNewest(old: Trail | undefined, page: Omit<Trail, 'first'>): Trail {
  if (!old?.records.length) return { ...page, first: 0 }
  const at = (list: AuditRecord[], r: AuditRecord) => list.findIndex((x) => JSON.stringify(x) === JSON.stringify(r))
  const added = at(page.records, old.records[0])
  if (added >= 0) return { ...old, records: [...page.records.slice(0, added), ...old.records], first: old.first + added }
  if (!page.records.length || at(old.records, page.records[0]) >= 0) return old // 늦은 조회
  return { ...page, first: old.first + page.records.length } // 그사이 한 쪽 넘게 늘어 사이가 빔
}

// U-022 중 업체를 찾는 데 쓰는 것
export type LineVendors = {
  rfq: Pick<Rfq, 'rfqId' | 'vendors'> | null
  erpTransfers?: { approvedAt?: string | null; receipts: { handoffReceiptId: string; rfqVendorId: string }[] }[]
}

export type Replied = { rfqVendorId: string | null; quoteIds: string[] } // U-059 중 견적의 업체를 찾는 데 쓰는 것

// 기록마다 가리키는 대상이 달라 업체, 초안, 견적, 접수의 ID를 모두 업체 이름과 이음. U-022는 업체마다 견적을 하나만 줘 견적은 회신(U-059)에서 찾음
export function namesOf({ rfq, erpTransfers = [] }: LineVendors, replies: Replied[] = [], approvals = new Map<string, string>()) {
  const names = new Map<string | number, string>()
  for (const { vendorName, vendorId, rfqVendorId, drafts } of rfq?.vendors ?? []) {
    if (vendorName) for (const id of [vendorId, rfqVendorId, ...drafts.map((d) => d.draftId)]) names.set(id, vendorName)
  }
  for (const [id, rfqVendorId] of [...replies.flatMap((r) => r.quoteIds.map((id) => [id, r.rfqVendorId])), ...erpTransfers.flatMap((t) => t.receipts.map((r) => [r.handoffReceiptId, r.rfqVendorId])), ...approvals]) {
    const name = names.get(rfqVendorId!)
    if (name) names.set(id!, name)
  }
  return names
}

// names에 있는 업체의 기록인지. 업체 하나만 넣은 names를 주면 그 업체의 기록을 고름
export const isAbout = ({ targetId, detail: d = {} }: AuditRecord, names: Map<string | number, string>) =>
  [targetId, d.vendor_id, d.rfq_vendor_id, d.draft_id, d.quote_id, ...(d.vendor_ids ?? []), ...(d.receipts ?? []).map((r) => r.rfq_vendor_id)].some((id) => names.has(id!))

// 승인 기록에는 무엇을 승인했는지가 없음. 협상 목표의 승인에만 시각(decided_at)이 없고, ERP 전송의 승인은 U-022와 시각이 같음. 메일은 승인 이력(approvals)에서 찾음
export function approvedOf({ kind, targetId, detail: d = {} }: AuditRecord, approvals: Map<string, string>, erpTransfers: LineVendors['erpTransfers'] = []) {
  if (kind !== 'APPROVED') return
  if (approvals.has(targetId)) return '메일'
  if (!d.decided_at) return '협상 목표'
  return erpTransfers.some((t) => Math.abs(Date.parse(t.approvedAt ?? '') - Date.parse(d.decided_at!)) < 1000) ? 'ERP 전송' : undefined
}

// 기록에서 열 수 있는 원본. 받은 메일(U-060), 견적서(U-071), 보내거나 승인한 메일(U-052)
export type Source = { mailMessageId: string } | { quoteId: string } | { draftId: string; versionNo?: number; draftVersionId?: string }
export type MailSource = Exclude<Source, { quoteId: string }>

// approvals는 메일의 승인 ID와 초안 ID. ERP 전송과 협상 목표의 승인은 메일이 아니라 없음
export function sourceOf({ kind, actor, targetType, targetId, detail: d = {} }: AuditRecord, approvals: Map<string, string>): Source | undefined {
  if (kind === 'REPLY_RECEIVED') return { mailMessageId: targetId }
  if (targetType === 'QUOTE') return { quoteId: targetId }
  if (kind === 'VENDOR_SELECTED' && d.quote_id) return { quoteId: d.quote_id }
  if ((kind === 'MAIL_SENT' || (kind === 'DRAFT_CREATED' && actor === 'mail.draft.create')) && d.draft_id) return { draftId: d.draft_id, versionNo: d.version_no }
  const draftId = kind === 'APPROVED' && approvals.get(targetId)
  if (draftId && d.draft_version_id) return { draftId, draftVersionId: d.draft_version_id }
}

// 보낸 메일은 기록할 때의 버전을 읽음. 승인 기록에는 버전 번호가 없어 최신부터 거슬러 찾음(U-052)
export async function readDraft({ draftId, versionNo, draftVersionId }: Exclude<MailSource, { mailMessageId: string }>, signal: AbortSignal) {
  const read = (no?: number) => api<Mail>('GET', `/mail-drafts/${encodeURIComponent(draftId)}${no ? `?versionNo=${no}` : ''}`, { signal })
  let mail = await read(versionNo)
  while (draftVersionId && mail.draftVersionId !== draftVersionId && mail.versionNo > 1) mail = await read(mail.versionNo - 1)
  if (draftVersionId && mail.draftVersionId !== draftVersionId) throw new ApiError('NOT_FOUND', '') // 승인하지 않은 버전을 승인한 메일로 보이지 않게 함
  return mail
}

const KIND: Record<string, string> = {
  PR_REGISTERED: 'ERP에 구매요청 등록', RECOMMEND_DONE: '업체 추천 완료', RFQ_TARGET_CONFIRMED: '견적요청 업체 확정', DRAFT_CREATED: '메일 초안 작성', APPROVED: '승인',
  MAIL_SENT: '메일 발송', REPLY_RECEIVED: '업체 회신 연결', QUOTE_EXTRACTED: '견적 내용 추출', COMPARISON_CREATED: '견적 비교표 작성', VENDOR_SELECTED: '업체 선정',
  ERP_TRANSFERRED: 'ERP 전송 완료', HOLD: '보류', RESUME: '재개',
}
const ACTION: Record<string, string> = { CANCEL_REQUESTED: '구매요청 등록 취소 요청', LATEST_QUOTE_CONFIRMED: '최신 견적 확정', SOURCE_SELECTED: '견적 PDF 선택', FIELDS_UPDATED: '견적 값 확인', LATE_DECIDED: '늦은 견적 반영 결정' }
const DEADLINE: Record<string, string> = { EXTEND: '회신 기한 연장', SEARCH_MORE: '추가 후보 찾기로 결정', REVIEW_RECEIVED: '받은 견적으로 진행' }
const LATE: Record<string, string> = { ACCEPTED: '늦은 견적 반영', DECLINED: '늦은 견적 제외' }

const RATING: Record<string, string> = { OK: '문제 없음', CAUTION: '주의', RISK: '위험', UNDETERMINED: '판단 불가' }
const SENT: Record<string, string> = { SUCCEEDED: '보냄', NOT_PROCESSED: '보내지 않음', FAILED: '보내지 않음', REJECTED: '거절됨' }
const RECEIPT: Record<string, string> = { RECEIVED: '접수됨', REJECTED: '거절됨', FAILED: '접수되지 않음' }
const COLLECTED: Record<string, string> = { FOUND: '찾음', UNRESOLVED: '찾지 못함' }
const withResult = (title: string, result?: string) => result ? `${title}: ${result}` : title

function titleOf({ kind, actor, targetType, toStatus, detail: d = {} }: AuditRecord) {
  if (kind === 'DRAFT_CREATED' && actor === 'negotiation.target.propose') return '협상 목표 초안 작성'
  if (kind === 'HOLD' || kind === 'RESUME') return `${targetType === 'PURCHASE_REQUEST' ? '구매요청 전체' : '품목'} ${KIND[kind]}`
  if (kind !== 'STATUS_CHANGED') return KIND[kind] ?? '업무 기록'
  // 상태가 그대로인 기록도 있어 담당자가 한 일을 상태보다 먼저 봄
  if (d.deadline_action === 'EXTEND' && targetType !== 'RFQ_VENDOR') return '회신 기한 연장 결정' // 업체마다 연장 기록이 따로 있음
  const did = LATE[d.late_decision!] ?? DEADLINE[d.deadline_action!] ?? ACTION[d.action!]
  if (did) return did
  if (d.revoke_requested) return '승인 철회 요청'
  if (d.decision === 'WITHDRAWN' || toStatus === 'WITHDRAWN') return '승인 철회'
  if (d.needs_buyer_reply === false) return '업체에 답변 완료'
  if (d.code === 'RECIPIENT_NOT_ALLOWED') return '받는 사람 문제로 메일 발송 막힘'
  if (targetType === 'MAIL_MESSAGE') return '회신 후보에서 업체 제외'
  if (targetType === 'HANDOFF_RECEIPT') return withResult('ERP 전송 결과 확인', toStatus === 'RECEIVED' && d.matched === false ? '승인한 내용과 다르게 접수됨' : RECEIPT[toStatus!])
  if (targetType === 'EVAL_COLLECT_ITEM') return withResult('업체 근거 조사', COLLECTED[toStatus!])
  if (targetType === 'EXECUTION') return withResult('메일 발송 결과 확인', SENT[toStatus!])
  if (d.review_rating) return withResult('법률 검토 완료', RATING[d.review_rating])
  if (d.legal_ack) return '법률 검토 사유 확인'
  if (d.end_reason) return '협상 종료'
  if (toStatus === 'NEGOTIATING') return '협상 시작'
  if (toStatus?.includes('DELETED')) return 'ERP에서 삭제됨'
  return withResult(targetType === 'RFQ_VENDOR' ? '업체 상태 변경' : '상태 변경', targetType === 'RFQ_VENDOR' ? STATUS[toStatus!] : undefined)
}

// 벤핏이 코드로 남긴 사유는 보여 주지 않음. approved는 승인한 것
export function recordOf(r: AuditRecord, names: Map<string | number, string>, me: { empNo: string; displayName: string }, approved?: string) {
  const d = r.detail ?? {}
  const one = [d.rfq_vendor_id, d.vendor_id, d.draft_id, r.targetId].find((id) => names.has(id!))
  const known = (d.vendor_ids ?? [one]).map((id) => names.get(id!)).filter(Boolean).join(', ')
  const unknown = d.vendor_ids?.filter((id) => !names.has(id)).length // 추천만 하고 견적을 요청하지 않은 업체는 이름을 모름
  const receipts = (d.receipts ?? []).map((x) => [names.get(x.rfq_vendor_id), x.receipt_no && `접수번호 ${x.receipt_no}`].filter(Boolean).join(' '))
  return {
    title: approved ? `${approved} 승인` : titleOf(r),
    who: r.actorKind !== 'USER' ? '벤핏' : r.actor === me.empNo ? me.displayName : r.actor ? `사번 ${r.actor}` : '담당자',
    lines: [
      unknown ? known ? `${known} 외 ${unknown}곳` : `업체 ${unknown}곳` : known,
      // 비교표 번호는 최종 검토와 이어서 매겨져 몇 번째 비교표인지 알 수 없음
      d.version_no && r.targetType !== 'QUOTE_COMPARISON' && `${r.targetType === 'QUOTE' ? '견적' : '초안'} ${d.version_no}번째 버전`,
      ...(d.fields ?? []).map((f) => NAMES[f.name] && `${NAMES[f.name]}: ${f.status === 'MISMATCH' ? '맞지 않는 값으로 표시' : '맞는 값 확인'}`),
      ...receipts,
      d.new_deadline && `새 기한 ${momentOf(d.new_deadline)}`,
      d.receipt_no && `접수번호 ${d.receipt_no}`,
      r.actorKind === 'USER' && !d.code && (d.reason ?? d.end_reason) && `사유: ${d.reason ?? d.end_reason}`,
      d.evidence_note && `확인한 근거: ${d.evidence_note}`,
    ].filter((x): x is string => !!x),
  }
}
