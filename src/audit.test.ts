import assert from 'node:assert/strict'
import { test } from 'node:test'
import { approvedOf, isAbout, namesOf, readDraft, recordOf, sourceOf, withNewest, type AuditRecord } from './audit.ts'

const me = { empNo: 'P1', displayName: '한지산' }
const vendor = (n: number, vendorName: string | null) => ({ rfqVendorId: `rv${n}`, vendorId: n, vendorName, needsBuyerReply: false, status: 'QUOTED', drafts: [{ draftId: `d${n}`, kind: 'RFQ_MAIL', status: 'DONE' }] })
const names = namesOf({ rfq: { rfqId: 'r1', vendors: [vendor(1, '한빛정밀'), vendor(2, null)] }, erpTransfers: [{ receipts: [{ handoffReceiptId: 'h1', rfqVendorId: 'rv1' }] }] }, [{ rfqVendorId: 'rv1', quoteIds: ['q1'] }, { rfqVendorId: 'rv1', quoteIds: ['q2'] }, { rfqVendorId: null, quoteIds: [] }])
const read = (more: Partial<AuditRecord>) => recordOf({ createdAt: '2026-12-29T01:00:00Z', kind: 'STATUS_CHANGED', actorKind: 'USER', actor: 'P1', targetType: 'QUOTE', targetId: 't', ...more }, names, me)

test('업체 이름, 버전, 접수번호를 붙이고, 이름을 모르는 업체는 수로 알림', () => {
  assert.deepEqual(read({ kind: 'VENDOR_SELECTED', targetType: 'QUOTE_COMPARISON', detail: { vendor_id: 1, rfq_vendor_id: 'rv1', version_no: 2 } }), { title: '업체 선정', who: '한지산', lines: ['한빛정밀'] })
  assert.deepEqual(read({ kind: 'COMPARISON_CREATED', targetType: 'QUOTE_COMPARISON', detail: { version_no: 3 } }), { title: '견적 비교표 작성', who: '한지산', lines: [] })
  assert.deepEqual(read({ kind: 'RFQ_TARGET_CONFIRMED', detail: { vendor_ids: [1, 2, 3] } }).lines, ['한빛정밀 외 2곳'])
  assert.deepEqual(read({ kind: 'RECOMMEND_DONE', detail: { vendor_ids: [2, 3] } }).lines, ['업체 2곳'])
  assert.deepEqual(read({ kind: 'RECOMMEND_DONE', detail: { vendor_ids: [1] } }).lines, ['한빛정밀'])
  assert.deepEqual(read({ kind: 'RECOMMEND_DONE', detail: { vendor_ids: [] } }).lines, [])
  assert.deepEqual(read({ kind: 'ERP_TRANSFERRED', actorKind: 'TOOL', actor: 'erp.transfer', detail: { receipts: [{ rfq_vendor_id: 'rv1', receipt_no: '80' }, { rfq_vendor_id: 'rv2', receipt_no: '81' }, { rfq_vendor_id: 'rv1' }, { rfq_vendor_id: 'rv2' }] } }), { title: 'ERP 전송 완료', who: '벤핏', lines: ['한빛정밀 접수번호 80', '접수번호 81', '한빛정밀'] })
})

test('업체 번호가 없는 기록은 초안, 견적, 접수로 업체를 찾음', () => {
  assert.deepEqual(read({ kind: 'MAIL_SENT', actorKind: 'TOOL', targetType: 'MAIL_MESSAGE', detail: { draft_id: 'd1', version_no: 1 } }), { title: '메일 발송', who: '벤핏', lines: ['한빛정밀', '초안 1번째 버전'] })
  assert.deepEqual(read({ targetType: 'DRAFT', targetId: 'd1', detail: { code: 'RECIPIENT_NOT_ALLOWED', reason: 'NO_RECIPIENT' } }), { title: '받는 사람 문제로 메일 발송 막힘', who: '한지산', lines: ['한빛정밀'] })
  // 업체가 견적을 다시 보내도 앞 견적의 업체를 찾음
  for (const targetId of ['q1', 'q2']) assert.deepEqual(read({ kind: 'QUOTE_EXTRACTED', targetId, detail: { version_no: 2 } }).lines, ['한빛정밀', '견적 2번째 버전'])
  assert.deepEqual(read({ targetType: 'HANDOFF_RECEIPT', targetId: 'h1', toStatus: 'RECEIVED', detail: { receipt_no: '80', evidence_note: 'ERP 화면에서 확인함' } }), { title: 'ERP 전송 결과 확인: 접수됨', who: '한지산', lines: ['한빛정밀', '접수번호 80', '확인한 근거: ERP 화면에서 확인함'] })
})

test('상태 변경은 무엇을 했는지로 바꿔 보여 줌', () => {
  const titles: [Partial<AuditRecord>, string][] = [
    [{ kind: 'DRAFT_CREATED', actor: 'negotiation.target.propose' }, '협상 목표 초안 작성'],
    [{ kind: 'DRAFT_CREATED', actor: 'mail.draft.create' }, '메일 초안 작성'],
    [{ targetType: 'APPROVAL', toStatus: 'APPROVED', detail: { revoke_requested: true } }, '승인 철회 요청'],
    [{ targetType: 'APPROVAL', detail: { decision: 'WITHDRAWN' } }, '승인 철회'],
    [{ targetType: 'APPROVAL', toStatus: 'WITHDRAWN' }, '승인 철회'],
    [{ targetType: 'RFQ_VENDOR', detail: { needs_buyer_reply: false } }, '업체에 답변 완료'],
    [{ targetType: 'MAIL_MESSAGE' }, '회신 후보에서 업체 제외'],
    [{ targetType: 'HANDOFF_RECEIPT', toStatus: 'NEW' }, 'ERP 전송 결과 확인'],
    [{ targetType: 'HANDOFF_RECEIPT', toStatus: 'RECEIVED', detail: { matched: false } }, 'ERP 전송 결과 확인: 승인한 내용과 다르게 접수됨'],
    [{ targetType: 'HANDOFF_RECEIPT', toStatus: 'REJECTED', detail: { matched: false } }, 'ERP 전송 결과 확인: 거절됨'],
    [{ targetType: 'EXECUTION', toStatus: 'SUCCEEDED' }, '메일 발송 결과 확인: 보냄'],
    [{ targetType: 'EXECUTION', toStatus: 'NOT_PROCESSED' }, '메일 발송 결과 확인: 보내지 않음'],
    [{ targetType: 'EVAL_COLLECT_ITEM', toStatus: 'FOUND' }, '업체 근거 조사: 찾음'],
    [{ targetType: 'EVAL_COLLECT_ITEM', toStatus: 'UNRESOLVED' }, '업체 근거 조사: 찾지 못함'],
    [{ targetType: 'PURCHASE_REQUEST', toStatus: 'RESULT_WAIT', detail: { action: 'CANCEL_REQUESTED' } }, '구매요청 등록 취소 요청'],
    [{ targetType: 'DRAFT_VERSION', detail: { review_rating: 'RISK' } }, '법률 검토 완료: 위험'],
    [{ targetType: 'DRAFT_VERSION', detail: { legal_ack: true } }, '법률 검토 사유 확인'],
    [{ targetType: 'RFQ_VENDOR', toStatus: 'NEGOTIATING' }, '협상 시작'],
    [{ targetType: 'RFQ_VENDOR', toStatus: 'NEGOTIATING', detail: { deadline_action: 'EXTEND' } }, '회신 기한 연장'],
    [{ targetType: 'PURCHASE_REQUEST_LINE', detail: { deadline_action: 'EXTEND' } }, '회신 기한 연장 결정'],
    [{ targetType: 'RFQ_VENDOR', toStatus: 'NO_REPLY' }, '업체 상태 변경: 미회신'],
    [{ targetType: 'PURCHASE_REQUEST_LINE', toStatus: 'PR_DELETED' }, 'ERP에서 삭제됨'],
    [{ targetType: 'PURCHASE_REQUEST_LINE', toStatus: 'LINE_DELETED' }, 'ERP에서 삭제됨'],
    [{ targetType: 'PURCHASE_REQUEST_LINE', detail: { deadline_action: 'SEARCH_MORE' } }, '추가 후보 찾기로 결정'],
    [{ detail: { action: 'LATE_DECIDED', late_decision: 'DECLINED' } }, '늦은 견적 제외'],
    [{ detail: { action: 'SOURCE_SELECTED' } }, '견적 PDF 선택'],
    [{ toStatus: 'QUOTED', detail: { action: 'SOMETHING_NEW' } }, '상태 변경'],
    [{ kind: 'HOLD', targetType: 'PURCHASE_REQUEST_LINE' }, '품목 보류'],
    [{ kind: 'HOLD', targetType: 'PURCHASE_REQUEST' }, '구매요청 전체 보류'],
    [{ kind: 'RESUME', targetType: 'PURCHASE_REQUEST_LINE' }, '품목 재개'],
    [{ kind: 'RESUME', targetType: 'PURCHASE_REQUEST' }, '구매요청 전체 재개'],
    [{ kind: 'SOMETHING_NEW' }, '업무 기록'],
  ]
  for (const [record, title] of titles) assert.equal(read(record).title, title)
})

test('바꾼 항목과 새 기한을 보여 줌', () => {
  assert.deepEqual(read({ detail: { action: 'FIELDS_UPDATED', fields: [{ name: 'finalAmount', status: 'BUYER_CONFIRMED' }, { name: 'unitPrice', status: 'MISMATCH' }, { name: 'newField', status: 'MISMATCH' }] } }), { title: '견적 값 확인', who: '한지산', lines: ['최종 금액: 맞는 값 확인', '단가: 맞지 않는 값으로 표시'] })
  assert.deepEqual(read({ targetType: 'RFQ_VENDOR', targetId: 'rv1', toStatus: 'REPLY_WAIT', detail: { deadline_action: 'EXTEND', new_deadline: '2026-12-31T03:00:00Z' } }), { title: '회신 기한 연장', who: '한지산', lines: ['한빛정밀', '새 기한 2026년 12월 31일 오후 12:00'] })
})

test('담당자가 쓴 사유만 보여 줌', () => {
  assert.deepEqual(read({ kind: 'HOLD', detail: { reason: 'MOQ' } }).lines, ['사유: MOQ'])
  assert.deepEqual(read({ targetType: 'RFQ_VENDOR', toStatus: 'QUOTED', detail: { end_reason: '목표 단가에 맞음' } }), { title: '협상 종료', who: '한지산', lines: ['사유: 목표 단가에 맞음'] })
  assert.deepEqual(read({ actorKind: 'SCHEDULE', actor: 'pr.delete', detail: { reason: 'PR_DELETED' } }).lines, [])
})

test('다른 담당자는 사번으로 보여 줌', () => {
  assert.equal(read({ actor: 'P2' }).who, '사번 P2')
  assert.equal(read({ actor: null }).who, '담당자')
})

test('기록마다 열 수 있는 원본을 찾고, 메일이 아닌 승인과 초안에는 붙이지 않음', () => {
  const approvals = new Map([['a1', 'd1']])
  const source = (more: Partial<AuditRecord>) => sourceOf({ createdAt: '', kind: 'STATUS_CHANGED', actorKind: 'USER', actor: 'P1', targetType: 'APPROVAL', targetId: 't', ...more }, approvals)
  assert.deepEqual(source({ kind: 'REPLY_RECEIVED', targetType: 'MAIL_MESSAGE', targetId: 'm1' }), { mailMessageId: 'm1' })
  assert.deepEqual(source({ kind: 'QUOTE_EXTRACTED', targetType: 'QUOTE', targetId: 'q1' }), { quoteId: 'q1' })
  assert.deepEqual(source({ kind: 'VENDOR_SELECTED', targetType: 'QUOTE_COMPARISON', detail: { quote_id: 'q1' } }), { quoteId: 'q1' })
  assert.deepEqual(source({ kind: 'MAIL_SENT', targetType: 'MAIL_MESSAGE', detail: { draft_id: 'd1', version_no: 2 } }), { draftId: 'd1', versionNo: 2 })
  assert.deepEqual(source({ kind: 'DRAFT_CREATED', actor: 'mail.draft.create', detail: { draft_id: 'd1', version_no: 1 } }), { draftId: 'd1', versionNo: 1 })
  assert.deepEqual(source({ kind: 'APPROVED', targetId: 'a1', detail: { draft_version_id: 'v1' } }), { draftId: 'd1', draftVersionId: 'v1' })
  for (const more of [{ kind: 'APPROVED', targetId: 'erp', detail: { draft_version_id: 'v2' } }, { kind: 'DRAFT_CREATED', actor: 'negotiation.target.propose', detail: { draft_id: 'd2', version_no: 1 } }, { targetType: 'MAIL_MESSAGE' }, { kind: 'HOLD' }]) assert.equal(source(more), undefined)
})

test('메일 승인 기록에도 업체 이름을 붙임', () => {
  const named = namesOf({ rfq: { rfqId: 'r1', vendors: [vendor(1, '한빛정밀')] } }, [], new Map([['a1', 'd1']]))
  assert.deepEqual(recordOf({ createdAt: '', kind: 'APPROVED', actorKind: 'USER', actor: 'P1', targetType: 'APPROVAL', targetId: 'a1', detail: { draft_version_id: 'v1' } }, named, me), { title: '승인', who: '한지산', lines: ['한빛정밀'] })
})

test('무엇을 승인했는지 구분하고, 모르면 승인으로만 보임', () => {
  const at = '2026-12-29T01:00:00.123456Z'
  const record = (targetId: string, decided_at?: string): AuditRecord => ({ createdAt: '', kind: 'APPROVED', actorKind: 'USER', actor: 'P1', targetType: 'APPROVAL', targetId, detail: { draft_version_id: 'v1', decided_at } })
  const approved = (r: AuditRecord) => approvedOf(r, new Map([['a1', 'd1']]), [{ approvedAt: null, receipts: [] }, { approvedAt: '2026-12-29T01:00:00.124Z', receipts: [] }])
  assert.equal(approved(record('a1', at)), '메일')
  assert.equal(approved(record('a2')), '협상 목표')
  assert.equal(approved(record('a3', at)), 'ERP 전송')
  assert.equal(approved({ ...record('a2'), kind: 'HOLD' }), undefined)
  assert.equal(approved(record('a4', '2026-12-29T02:00:00Z')), undefined)
  assert.deepEqual(['ERP 전송', undefined].map((what) => recordOf(record('a3'), names, me, what).title), ['ERP 전송 승인', '승인'])
})

test('승인한 버전을 최신부터 거슬러 찾고, 없으면 다른 버전을 보이지 않음', async (t) => {
  const asked: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url)
    const versionNo = Number(url.match(/versionNo=(\d+)/)?.[1] ?? 3)
    return Response.json({ data: { draftVersionId: `v${versionNo}`, versionNo } })
  })
  const { signal } = new AbortController()
  assert.equal((await readDraft({ draftId: 'd1', draftVersionId: 'v1' }, signal)).versionNo, 1)
  assert.deepEqual(asked, ['', '?versionNo=2', '?versionNo=1'].map((q) => `/api/v1/mail-drafts/d1${q}`))
  await assert.rejects(readDraft({ draftId: 'd1', draftVersionId: 'v9' }, signal), { code: 'NOT_FOUND' })
})

test('한 업체의 기록만 고르고, 업체를 모르는 기록은 어느 업체에도 넣지 않음', () => {
  const own = (n: number) => namesOf({ rfq: { rfqId: 'r1', vendors: [vendor(n, '같은 이름')] }, erpTransfers: [{ receipts: [{ handoffReceiptId: 'h1', rfqVendorId: 'rv1' }] }] }, [{ rfqVendorId: 'rv1', quoteIds: ['q1'] }], new Map([['a1', 'd1']]))
  const about = (more: Partial<AuditRecord>) => [1, 2].filter((n) => isAbout({ createdAt: '', kind: 'STATUS_CHANGED', actorKind: 'USER', actor: 'P1', targetType: 'X', targetId: 't', ...more }, own(n)))
  for (const targetId of ['rv1', 'd1', 'q1', 'a1', 'h1']) assert.deepEqual(about({ targetId }), [1])
  for (const detail of [{ vendor_id: 1 }, { rfq_vendor_id: 'rv1' }, { draft_id: 'd1' }, { quote_id: 'q1' }]) assert.deepEqual(about({ detail }), [1])
  assert.deepEqual(about({ detail: { vendor_ids: [1, 2] } }), [1, 2])
  assert.deepEqual(about({ detail: { receipts: [{ rfq_vendor_id: 'rv2' }] } }), [2])
  assert.deepEqual(about({ kind: 'HOLD' }), [])
})

test('다시 읽으면 새 기록만 앞에 붙이고, 읽어 둔 이전 기록과 열어 둔 기록의 번호를 지킴', () => {
  const record = (n: number): AuditRecord => ({ createdAt: `t${n}`, kind: 'HOLD', actorKind: 'USER', actor: 'P1', targetType: 'X', targetId: 't' })
  const page = (ns: number[], cursor: string | null = 'c') => ({ records: ns.map(record), cursor })
  const numbers = ({ records, first }: ReturnType<typeof withNewest>) => Object.fromEntries(records.map((r, i) => [r.createdAt, first - i]))
  const old = withNewest(undefined, page([3, 2, 1], 'older'))
  const next = withNewest(old, page([5, 4, 3]))
  assert.deepEqual([next.records.map((r) => r.createdAt), next.cursor], [['t5', 't4', 't3', 't2', 't1'], 'older'])
  for (const t of ['t3', 't2', 't1']) assert.equal(numbers(next)[t], numbers(old)[t])
  assert.equal(new Set(Object.values(numbers(next))).size, 5)
  assert.equal(withNewest(next, page([4, 3, 2])), next) // 늦은 조회
  assert.equal(withNewest(next, page([])), next)
  const jumped = withNewest(next, page([9, 8, 7], 'new')) // 사이가 비면 새로 읽은 것만 보임
  assert.deepEqual([jumped.records.length, jumped.cursor], [3, 'new'])
  assert.ok(Object.values(numbers(jumped)).every((n) => !Object.values(numbers(next)).includes(n)))
})
