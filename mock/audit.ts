// 업무 기록의 가짜 응답(U-023). 보류와 메일의 승인, 발송은 실제로 처리한 대로 나오고 나머지는 정해 둔 기록임. 회신과 견적의 기록은 /chat/line-1033에서 봄
import { sendsOf } from './mail.ts'
import { sentOf } from './quotes.ts'

type Entry = { createdAt: string; kind: string; actorKind: string; actor: string; targetType: string; targetId: string }
const PAGE = 8
const start = Date.now()

export function worksOf(n: number, holds: Entry[], cursor: string | null) {
  const line = `line-${n}`
  const work = (hours: number, kind: string, actorKind: string, actor: string, targetType: string, targetId: string, more = {}): Entry => ({ createdAt: new Date(start - hours * 3600_000).toISOString(), ...(kind !== 'PR_REGISTERED' && { purchaseRequestLineId: line }), kind, actorKind, actor, targetType, targetId, ...more })
  const rv = (id: number) => `rv-${n}-${id}`
  const all = [
    ...holds,
    ...sendsOf(n).flatMap((s) => {
      const at = { createdAt: s.startedAt, purchaseRequestLineId: line }
      return [
        ...(s.status === 'SUCCEEDED' ? [{ ...at, kind: 'MAIL_SENT', actorKind: 'TOOL', actor: 'mail.send', targetType: 'MAIL_MESSAGE', targetId: s.executionId, detail: { draft_id: s.draftId, version_no: s.versionNo } }] : []),
        { ...at, kind: 'APPROVED', actorKind: 'USER', actor: 'E2001', targetType: 'APPROVAL', targetId: s.approvalId, detail: { draft_version_id: s.targetId, decided_at: s.startedAt } },
      ]
    }),
    ...sentOf(n).map((t) => ({ createdAt: t.approvedAt, purchaseRequestLineId: line, kind: 'APPROVED', actorKind: 'USER', actor: 'E2001', targetType: 'APPROVAL', targetId: `ap-${t.draftId}`, detail: { draft_version_id: `${t.draftId}-v1`, decided_at: t.approvedAt } })),
    ...(n !== 1033 ? [] : [
      work(0.5, 'APPROVED', 'USER', 'E2001', 'APPROVAL', 'ap-target', { detail: { draft_version_id: 'target-v1' } }),
      work(1, 'STATUS_CHANGED', 'USER', 'E2001', 'QUOTE', 'q-4', { toStatus: 'VALID', detail: { action: 'FIELDS_UPDATED', fields: [{ name: 'finalAmount', status: 'BUYER_CONFIRMED' }, { name: 'unitPrice', status: 'MISMATCH' }] } }),
      work(2, 'QUOTE_EXTRACTED', 'TOOL', 'quote.extract', 'QUOTE', 'q-4', { detail: { version_no: 3 } }),
      work(2, 'REPLY_RECEIVED', 'EVENT_HANDLER', 'mail.collect', 'MAIL_MESSAGE', 'late', { detail: { vendor_id: 1, rfq_vendor_id: rv(1) } }),
      work(5, 'REPLY_RECEIVED', 'EVENT_HANDLER', 'mail.collect', 'MAIL_MESSAGE', 'question', { detail: { vendor_id: 2, rfq_vendor_id: rv(2) } }),
      work(6, 'STATUS_CHANGED', 'USER', 'E2002', 'RFQ_VENDOR', rv(4), { toStatus: 'REPLY_WAIT', detail: { deadline_action: 'EXTEND', new_deadline: new Date(start + 72 * 3600_000).toISOString() } }),
      work(26, 'REPLY_RECEIVED', 'EVENT_HANDLER', 'mail.collect', 'MAIL_MESSAGE', 'first', { detail: { vendor_id: 6, rfq_vendor_id: rv(6) } }),
      work(30, 'REPLY_RECEIVED', 'EVENT_HANDLER', 'mail.collect', 'MAIL_MESSAGE', 'quote', { detail: { vendor_id: 1, rfq_vendor_id: rv(1) } }),
      work(50, 'DRAFT_CREATED', 'AGENT', 'mail.draft.create', 'DRAFT_VERSION', 'v1', { detail: { draft_id: `d-${n}-1`, version_no: 1 } }),
      work(51, 'RFQ_TARGET_CONFIRMED', 'USER', 'E2001', 'PURCHASE_REQUEST_LINE', line, { detail: { vendor_ids: [1, 2, 3, 4, 5, 6] } }),
    ]),
    work(52, 'RECOMMEND_DONE', 'AGENT', 'vendor.recommend', 'EVAL_RUN', `run-${n}`, { detail: { vendor_ids: [1, 2, 3, 4, 5, 9, 10] } }),
    work(53, 'STATUS_CHANGED', 'TOOL', 'vendor.observe', 'EVAL_COLLECT_ITEM', `item-${n}-2`, { toStatus: 'UNRESOLVED' }),
    work(53, 'STATUS_CHANGED', 'TOOL', 'vendor.observe', 'EVAL_COLLECT_ITEM', `item-${n}-1`, { toStatus: 'FOUND' }),
    work(60, 'PR_REGISTERED', 'USER', 'E1001', 'PURCHASE_REQUEST', `pr-${n}`, { detail: { erp_pr_no: `PR-2026-${n}` } }),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const from = cursor ? all.length - Number(cursor) : 0 // 커서는 남은 기록 수. 그사이 새 기록이 앞에 붙어도 같은 곳부터 이어짐
  return { data: all.slice(from, from + PAGE), meta: { nextCursor: from + PAGE < all.length ? String(all.length - from - PAGE) : null, partial: false } }
}
