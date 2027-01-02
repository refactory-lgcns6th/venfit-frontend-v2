import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkedOf, editOf, failedWith, isBehind, isCurrent, isSaved, missingOf, noticeOf, outdated, refusedOf, renewable, resolutionOf, resolvedOf, sentOf, unresolvedOf, withDecision, withSaved, type Mail } from './mail.ts'

const mail = (over: Partial<Mail>): Mail => ({ draftVersionId: 'v1', kind: 'RFQ_MAIL', versionNo: 1, payloadHash: 'h1', to: ['a@example.com'], recipientCheck: 'MATCHED', subject: '', body: '', attachments: [], status: 'APPROVAL_WAIT', holdReason: null, needsReapproval: false, changesFromLastApproved: null, isFallbackModel: false, fallbackAckAt: null, approvals: [], priceCutRequested: false, legalReview: null, ...over })

test('받는 사람에 할 일이 있을 때만 알림', () => {
  assert.equal(noticeOf(mail({})).recipient, undefined)
  assert.equal(noticeOf(mail({ recipientCheck: 'NOT_APPLICABLE' })).recipient, undefined)
  assert.match(noticeOf(mail({ to: [], recipientCheck: 'EMAIL_NOT_MATCHED' })).recipient!, /비어 있어요. 받는 사람을 넣어야/)
  assert.match(noticeOf(mail({ to: [], recipientCheck: 'CHECK_FAILED' })).recipient!, /확인하지 못했어요. 받는 사람을 넣어야/)
  assert.match(noticeOf(mail({ to: [], recipientCheck: 'VENDOR_NOT_REGISTERED' })).recipient!, /거래처와 담당자 이메일/)
  assert.equal(noticeOf(mail({ status: 'DONE', recipientCheck: 'EMAIL_NOT_MATCHED' })).recipient, undefined)
  assert.equal(noticeOf(mail({ status: 'DONE', recipientCheck: 'CHECK_FAILED' })).uncertain, false)
})

test('다시 승인할 이유와 대체 모델 확인을 알림', () => {
  assert.match(noticeOf(mail({ needsReapproval: true, changesFromLastApproved: ['to', 'subject'] })).reapproval!, /바뀐 곳: 받는 사람, 제목$/)
  assert.match(noticeOf(mail({ isFallbackModel: true })).fallback!, /승인하기 전에/)
  assert.match(noticeOf(mail({ isFallbackModel: true, fallbackAckAt: '2026-12-28T00:00:00Z' })).fallback!, /확인했어요/)
  assert.equal(noticeOf(mail({ status: 'NEW' })).status, '확인 안 됨')
})

test('보내기 전에만 고칠 수 있음', () => {
  assert.equal(noticeOf(mail({})).editable, true)
  assert.equal(noticeOf(mail({ status: 'WRITING' })).editable, true)
  for (const status of ['EXECUTING', 'DONE', 'CLOSED', 'SUPERSEDED', 'HOLD']) assert.equal(noticeOf(mail({ status })).editable, false)
})

test('응답을 못 받아도 저장된 판과 같으면 저장된 것으로 봄', () => {
  const edit = { ...editOf(mail({})), subject: '새 제목' }
  assert.equal(isSaved(mail({ subject: '새 제목', payloadHash: 'h2' }), edit), true)
  for (const other of [{ subject: '남이 고친 제목' }, { subject: '새 제목', to: ['other@example.com'] }, { subject: '새 제목', body: '남이 고친 본문' }]) assert.equal(isSaved(mail({ ...other, payloadHash: 'h2' }), edit), false, JSON.stringify(other))
  assert.equal(isSaved(mail({}), editOf(mail({}))), false) // 고치기만 누르고 아직 바꾸지 않음
  assert.equal(editOf(mail({ to: [] })).to, '')
})

test('보내도 되는 초안만 승인할 수 있음', () => {
  assert.equal(noticeOf(mail({})).sendable, true)
  assert.equal(noticeOf(mail({ recipientCheck: 'NOT_APPLICABLE' })).sendable, true)
  assert.equal(noticeOf(mail({ isFallbackModel: true, fallbackAckAt: '2026-12-28T00:00:00Z' })).sendable, true)
  for (const over of [{ to: [] }, { recipientCheck: 'EMAIL_NOT_MATCHED' }, { recipientCheck: 'CHECK_FAILED' }, { recipientCheck: null }, { holdReason: '예산 확인' }, { isFallbackModel: true }, { status: 'WRITING' }, { status: 'EXECUTING' }, { status: 'DONE' }]) assert.equal(noticeOf(mail(over)).sendable, false, JSON.stringify(over))
  assert.equal(noticeOf(mail({ isFallbackModel: true })).needsAck, true)
  assert.equal(noticeOf(mail({ isFallbackModel: true, status: 'DONE' })).needsAck, false)
})

test('내용이 없는 초안은 고치거나 승인할 수 없음', () => {
  const { empty, editable, sendable } = noticeOf(mail({ payloadHash: null, status: 'WRITING' }))
  assert.deepEqual([empty, editable, sendable], [true, false, false])
  assert.deepEqual([noticeOf(mail({})).empty, noticeOf(mail({})).editable], [false, true])
})

test('보냈는지 모르면 보내지 못했다고 하지 않음', () => {
  assert.match(sentOf('SUCCEEDED').text, /보냈어요/)
  assert.match(sentOf('REJECTED').text, /보내지 못했어요/)
  for (const status of ['STARTED', 'UNKNOWN', 'NEW']) assert.match(sentOf(status).text, /확인하지 못했어요/)
  assert.match(refusedOf({ code: 'NETWORK', message: '', details: [] }), /확인하지 못했어요/)
  assert.equal(refusedOf({ code: 'NEW', message: '서버 문장', details: [] }), '서버 문장')
})

test('견적을 요청할 수 없는 업체면 보내지 않았다는 것과 사유를 함께 알림', () => {
  assert.equal(refusedOf({ code: 'VENDOR_NOT_ELIGIBLE', message: 'ERP에서 거래가 중지된 업체입니다.', details: [] }), '메일을 보내지 않았어요. 사유: ERP에서 거래가 중지된 업체입니다.')
})

test('ERP 승인 전이면 다시 승인하라고 하고 종결됐으면 하지 않음', () => {
  const refused = (details: unknown[]) => refusedOf({ code: 'ERP_NOT_READY', message: '', details })
  assert.match(refused([]), /다시 승인해 주세요/)
  assert.match(refused(['CLOSED']), /종결된/)
  assert.doesNotMatch(refused(['CLOSED']), /다시 승인/)
})

test('지금 키로 보낸 메일이 나가지 않았을 때만 다음 승인을 새 키로 보냄', () => {
  const key = '00000000-0000-4000-8000-000000000001'
  const sent = (requestKey: string, status: string) => failedWith({ requestKey, status }, key)
  assert.deepEqual([sent('00000000000040008000000000000001', 'FAILED'), sent(key, 'REJECTED')], [true, true])
  assert.deepEqual([sent('00000000000040008000000000000002', 'FAILED'), sent(key, 'UNKNOWN'), failedWith({ requestKey: key, status: 'FAILED' })], [false, false, false])
})

test('보냈는지 모르거나 장애이거나 요청 키가 충돌하거나 접수 기록을 보기 전에 막히면 다음 승인도 같은 키로 보냄', () => {
  assert.deepEqual(['NETWORK', 'UNKNOWN', 'IDEMPOTENCY_CONFLICT', 'MAIL_UNAVAILABLE', 'POLICY_UNAVAILABLE', 'ERP_UNAVAILABLE', 'NETWORK_NOT_ALLOWED', 'FORBIDDEN', 'ERP_NOT_READY', 'VERSION_MISMATCH'].map((code) => renewable({ code })), [false, false, false, false, false, false, false, false, true, true])
})

test('확인해도 모르면 보냈다거나 보내지 못했다고 하지 않음', () => {
  assert.match(checkedOf('SUCCEEDED').text, /나간 것을 확인/)
  for (const status of ['FAILED', 'REJECTED', 'NOT_PROCESSED']) assert.match(checkedOf(status).text, /나가지 않은 것을 확인/)
  for (const status of ['STARTED', 'UNKNOWN', 'NEW']) assert.match(checkedOf(status).text, /아직.*확인하지 못했어요/)
  assert.equal(noticeOf(mail({ status: 'EXECUTING' })).waiting, true)
  assert.equal(noticeOf(mail({})).waiting, false)
})

test('거절한 판만 거절했다고 하고, 고치면 다시 승인할 수 있음', () => {
  const approvals = [{ approvalId: 'a1', decision: 'REJECTED', approvedPayloadHash: 'h1' }]
  assert.equal(noticeOf(mail({ status: 'WRITING', approvals })).rejected, true)
  assert.equal(noticeOf(mail({ status: 'WRITING', approvals })).rejectable, false)
  assert.equal(noticeOf(mail({ status: 'WRITING', approvals, payloadHash: 'h2' })).rejected, false)
  assert.equal(noticeOf(mail({ status: 'APPROVAL_WAIT', approvals })).rejected, false)
  assert.equal(noticeOf(mail({ status: 'EXECUTING' })).rejectable, false)
})

test('방금 저장하거나 보낸 것보다 늦은 조회를 알아봄', () => {
  const [a, b] = ['a', 'b'].map((approvalId) => ({ approvalId, decision: 'APPROVED', approvedPayloadHash: 'h1' }))
  const late = (got: Partial<Mail>, known: Partial<Mail>) => isBehind(mail(got), mail(known))
  assert.equal(late({}, {}), false)
  assert.deepEqual([late({ versionNo: 1 }, { versionNo: 2 }), late({ versionNo: 3 }, { versionNo: 2, approvals: [a], fallbackAckAt: 't' })], [true, false])
  assert.deepEqual([late({}, { fallbackAckAt: 't' }), late({ fallbackAckAt: 't' }, { fallbackAckAt: 't' })], [true, false])
  const legal = (reasonText: string) => ({ reviewRating: 'RISK', reasonText, requiresRiskAck: true, facts: [], missingInfo: [], legalRefs: [] })
  assert.deepEqual(['같음', '다시 검토함'].map((text) => late({ status: 'ACK_WAIT', legalReview: legal(text) }, { legalReview: legal('같음') })), [true, false]) // 사유를 확인한 것이 아직 보이지 않음
  assert.equal(isBehind(mail({ status: 'ACK_WAIT', legalReview: legal('같음') }), mail({ legalReview: legal('같음') }), true), false) // 다른 화면에서 다시 검토해 같은 이유가 나옴
  assert.equal(isBehind(mail({}), mail({ versionNo: 2 }), true), true)
  assert.deepEqual([late({}, { status: 'DONE', approvals: [a] }), late({ status: 'DONE', approvals: [a] }, { status: 'DONE', approvals: [a] })], [true, false])
  assert.equal(late({ status: 'EXECUTING', approvals: [a] }, { status: 'DONE', approvals: [a] }), true)
  assert.equal(late({ status: 'EXECUTING', approvals: [b, a] }, { approvals: [a] }), false) // 다른 곳에서 다시 승인함
  assert.equal(late({ status: 'EXECUTING', approvals: [a] }, { status: 'EXECUTING', approvals: [a] }), false) // 아직 결과를 모름
  assert.equal(late({ approvals: [a] }, { status: 'EXECUTING', approvals: [a] }), false) // 그사이 나가지 않은 것이 확인됨
})

test('메일의 상태가 바뀌면 앞서 알린 발송 결과는 옛 말임', () => {
  const old = (result: string, status: string) => outdated(mail({ status }), sentOf(result))
  assert.deepEqual([old('UNKNOWN', 'EXECUTING'), old('UNKNOWN', 'DONE'), old('UNKNOWN', 'APPROVAL_WAIT')], [false, true, true])
  assert.deepEqual([old('FAILED', 'APPROVAL_WAIT'), old('FAILED', 'DONE'), old('FAILED', 'EXECUTING')], [false, true, true])
  assert.deepEqual([old('SUCCEEDED', 'DONE'), old('SUCCEEDED', 'APPROVAL_WAIT'), old('SUCCEEDED', 'EXECUTING')], [false, true, true])
  assert.deepEqual(['FAILED', 'SUCCEEDED', 'UNKNOWN'].map((r) => old(r, 'CLOSED')), [false, false, true]) // 끝난 업무에서 결과를 확인함
  assert.equal(outdated(mail({ status: 'DONE' }), {}), false)
})

test('저장하거나 승인한 메일에 앞 판의 확인과 재승인 안내를 남기지 않음', () => {
  const before = mail({ isFallbackModel: true, fallbackAckAt: 't', needsReapproval: true, status: 'WRITING' })
  const saved = withSaved(before, { ...editOf(before), subject: '새 제목', body: '새 본문' }, { versionNo: 2, payloadHash: 'h2' })
  assert.deepEqual([saved.subject, saved.status, saved.needsReapproval, noticeOf(saved).needsAck, saved.recipientCheck], ['새 제목', 'APPROVAL_WAIT', false, true, 'MATCHED'])
  assert.equal(isBehind(mail({ versionNo: 2, payloadHash: 'h2', isFallbackModel: true }), saved), false)
  assert.deepEqual([saved.body, saved.versionNo, saved.payloadHash, saved.to], ['새 본문', 2, 'h2', before.to])
  assert.deepEqual(withSaved(before, { ...editOf(before), to: '' }, { versionNo: 2, payloadHash: 'h2' }).to, before.to) // 비운 받는 사람은 보내지 않음
  const moved = withSaved(before, { ...editOf(before), to: 'b@example.com' }, { versionNo: 2, payloadHash: 'h2' })
  assert.deepEqual([moved.to, moved.recipientCheck], [['b@example.com'], null])
  const sent = withDecision(before, 'DONE', 'a1', 'APPROVED')
  assert.deepEqual([sent.status, sent.needsReapproval, sent.approvals.length, isBehind(before, sent)], ['DONE', false, 1, true])
  assert.deepEqual(withDecision(sent, 'WRITING', 'a2', 'REJECTED').approvals.map((a) => a.approvalId), ['a2', 'a1']) // 백엔드처럼 최근 것부터 둠
  assert.deepEqual(sent.approvals[0], { approvalId: 'a1', decision: 'APPROVED', approvedPayloadHash: before.payloadHash })
})

test('결과를 기다리는 메일에는 마지막 승인의 발송만 씀', () => {
  const approval = (approvalId: string, decision = 'APPROVED') => ({ approvalId, decision, approvedPayloadHash: 'h1' })
  const now = mail({ status: 'EXECUTING', approvals: [approval('a3', 'WITHDRAWN'), approval('a2'), approval('a1')] })
  assert.deepEqual([isCurrent(now, { approvalId: 'a2' }), isCurrent(now, { approvalId: 'a1' }), isCurrent(now), isCurrent(mail({}))], [true, false, false, false])
})

test('직접 정한 결과는 고른 쪽의 값만 보내고 빠진 값을 알림', () => {
  const now = new Date('2026-12-29T01:00:00Z') // 한국 시간 10시
  const typed = { of: 'e1', sentAt: '2026-12-29T09:30', messageId: ' 123 ', closed: true, note: ' ERP 화면에서 확인함 ' }
  const none = { externalRef: null, startedAt: '2026-12-29T00:35:00Z' } // 한국 시간 9시 35분
  assert.equal(missingOf({ ...typed, sent: true }, none, now), undefined)
  assert.equal(missingOf({ ...typed, sent: false }, none, now), undefined)
  assert.match(missingOf(typed, none, now)!, /골라/)
  assert.match(missingOf({ ...typed, sent: true, sentAt: '' }, none, now)!, /시각을 넣어/)
  assert.match(missingOf({ ...typed, sent: true, sentAt: '2026-12-29T10:01' }, none, now)!, /늦을 수 없/)
  for (const sentAt of ['2026-12-29T09:24', '0026-12-29T09:30']) assert.match(missingOf({ ...typed, sent: true, sentAt }, none, now)!, /승인한 시각보다/)
  assert.match(missingOf({ ...typed, sent: true, messageId: ' ' }, none, now)!, /메일 번호/)
  assert.equal(missingOf({ ...typed, sent: true, messageId: '' }, { ...none, externalRef: '7' }, now), undefined)
  assert.match(missingOf({ ...typed, sent: false, closed: false }, none, now)!, /남은 메일/)
  assert.match(missingOf({ ...typed, sent: false, note: ' 아홉 글자입니다 ' }, none, now)!, /10자/)
  assert.deepEqual(resolutionOf({ ...typed, sent: true }, none), { resolution: 'CONFIRMED_SENT', sentAt: '2026-12-29T09:30:00+09:00', messageId: '123', evidenceNote: 'ERP 화면에서 확인함' })
  assert.deepEqual(resolutionOf({ ...typed, sent: true }, { externalRef: '7' }), { resolution: 'CONFIRMED_SENT', sentAt: '2026-12-29T09:30:00+09:00', evidenceNote: 'ERP 화면에서 확인함' })
  assert.deepEqual(resolutionOf({ ...typed, sent: false }, none), { resolution: 'CONFIRMED_NOT_SENT', documentClosed: true, evidenceNote: 'ERP 화면에서 확인함' })
})

test('직접 정한 값과 달라도 저장된 결과를 알림', () => {
  const sent = resolvedOf('SUCCEEDED', true, 'UNKNOWN', false)
  assert.deepEqual([sent.status, sent.error], ['DONE', undefined])
  assert.match(sent.text, /나간 것으로 정했어요/)
  assert.match(resolvedOf('SUCCEEDED', false, 'SENT', false).text, /ERP에서 메일이 나간 것이 확인/)
  const unsent = resolvedOf('NOT_PROCESSED', false, 'NOT_FOUND', false)
  assert.deepEqual([unsent.status, unsent.error], ['APPROVAL_WAIT', undefined])
  assert.match(unsent.text, /나가지 않은 것으로 정했어요/)
  const queued = resolvedOf('NOT_PROCESSED', false, 'QUEUED', false)
  assert.equal(queued.error, true)
  assert.match(queued.text, /남아 있어요.*다시 승인/)
  assert.doesNotMatch(resolvedOf('NOT_PROCESSED', false, 'QUEUED', true).text, /다시 승인/) // 끝난 업무는 다시 승인할 수 없음
  assert.match(resolvedOf('FAILED', true, 'FAILED', false).text, /ERP에서 메일이 나가지 않은 것이 확인/)
  assert.match(resolvedOf('UNKNOWN', true, 'UNKNOWN', false).text, /아직.*확인하지 못했어요/)
})

test('결과를 저장하지 못한 까닭을 알리고, 모르면 모른다고 함', () => {
  assert.match(unresolvedOf({ code: 'NETWORK', message: '' }), /저장됐는지 확인하지 못했어요/)
  assert.match(unresolvedOf({ code: 'ALREADY_COMPLETED', message: '' }), /이미 결과가 정해진/)
  assert.match(unresolvedOf({ code: 'MAIL_UNAVAILABLE', message: '' }), /저장하지 않았어요/)
  assert.equal(unresolvedOf({ code: 'VALIDATION_FAILED', message: '서버 문장' }), '서버 문장')
})

test('보류한 채 삭제돼도 통지 메일은 보낼 수 있음', () => {
  const held = { holdReason: '예산 확인' }
  assert.deepEqual([noticeOf(mail({ ...held, kind: 'NOTICE_MAIL' })).hold, noticeOf(mail({ ...held, kind: 'NOTICE_MAIL' })).sendable], [null, true])
  assert.deepEqual([noticeOf(mail(held)).hold, noticeOf(mail(held)).sendable], ['예산 확인', false])
})
