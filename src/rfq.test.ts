import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bodyOf, rejectedOf, repliedTo, sentAny, underway, valuesOf, written, type Rfq } from './rfq.ts'

const vendor = (vendorId: number, status: string, sentAt: string | null = null) => ({ rfqVendorId: `rv${vendorId}`, vendorId, vendorName: `업체${vendorId}`, status, drafts: status === 'SELECTED' ? [] : [{ draftId: `d${vendorId}`, kind: 'RFQ_MAIL', status: sentAt ? 'DONE' : 'APPROVAL_WAIT', sentAt }] })
const rfq = (...vendors: Rfq['vendors']): Rfq => ({ rfqId: 'r', replyDeadline: '2027-01-04T14:59:59Z', conditions: { deliveryPlace: '아산 1공장', paymentTerms: null }, vendors })
const now = new Date('2026-12-28T00:00:00Z')

test('고르기만 했거나 해제한 업체는 견적요청 중으로 보지 않음', () => {
  assert.deepEqual(underway(rfq(vendor(1, 'SELECTED'), vendor(2, 'REMOVED'), vendor(3, 'REPLY_WAIT'), vendor(4, 'NEW_STATUS'))).map((v) => [v.vendorId, v.text]), [[3, '회신 대기'], [4, '진행 중']])
  assert.deepEqual(underway(null), [])
  assert.deepEqual(underway(rfq(vendor(3, 'REPLY_WAIT'), vendor(4, 'NO_REPLY'), vendor(5, 'QUOTED'), vendor(6, 'QUOTE_REVIEW'))).map((v) => v.replied), [false, false, true, true]) // 회신한 업체가 있어야 비교함
})

test('메일을 거절한 업체는 승인 대기로 보이지 않음', () => {
  const draft = (status: string) => ({ draftId: 'd', kind: 'RFQ_MAIL', status })
  const rejected = { ...vendor(1, 'DRAFT_APPROVAL_WAIT'), drafts: [draft('WRITING')] }
  const again = { ...vendor(2, 'DRAFT_APPROVAL_WAIT'), drafts: [draft('WRITING'), draft('CLOSED')] } // 닫힌 초안은 보지 않음
  assert.deepEqual(underway(rfq(rejected, again)).map((v) => v.text), ['초안 수정 필요', '초안 수정 필요'])
})

test('보내기 전이거나 결과를 모르는 메일만 할 일로 봄', () => {
  const states = ['DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'SEND_RESULT_WAIT', 'REPLY_WAIT', 'ENDED']
  assert.deepEqual(underway(rfq(...states.map((s, i) => vendor(i, s)))).map((v) => v.open), [true, true, true, false, false])
  const again = { ...vendor(1, 'DRAFT_APPROVAL_WAIT'), drafts: [{ draftId: 'new', kind: 'RFQ_MAIL', status: 'APPROVAL_WAIT' }, { draftId: 'old', kind: 'RFQ_MAIL', status: 'CLOSED' }] }
  assert.deepEqual(underway(rfq(again)).map((v) => v.draftId), ['new']) // 닫힌 초안은 열지 않음
  const closed = (status: string) => ({ ...vendor(1, status), drafts: [{ draftId: 'old', kind: 'RFQ_MAIL', status: 'CLOSED' }, { draftId: 'last', kind: 'RFQ_MAIL', status: 'CLOSED' }, { draftId: 'gone', kind: 'RFQ_MAIL', status: 'SUPERSEDED' }, { draftId: 'ask', kind: 'REINQUIRY_MAIL', status: 'CLOSED' }] })
  assert.deepEqual(underway(rfq(closed('ENDED'), closed('DRAFT_APPROVAL_WAIT'))).map((v) => [v.draftId, v.open]), [['last', false], [undefined, true]]) // 끝난 업무에서는 마지막 메일의 결과를 봄
  const ended = { ...vendor(1, 'ENDED'), drafts: [...vendor(1, 'ENDED', 't').drafts, { draftId: 'old', kind: 'RFQ_MAIL', status: 'CLOSED' }] }
  assert.deepEqual(underway(rfq(ended)).map((v) => v.draftId), ['d1']) // 보낸 메일이 있으면 그것을 봄
})

test('보낸 뒤에만 회신을 볼 수 있고, 답변할 질문과 확인하지 못한 회신을 알림', () => {
  const states = ['DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'SEND_RESULT_WAIT', 'REPLY_CHECK_WAIT', 'ENDED']
  assert.deepEqual(underway(rfq(...states.map((s, i) => vendor(i, s)))).map((v) => [v.mailed, v.unsure]), [[false, false], [false, false], [true, false], [true, true], [false, false]])
  assert.equal(underway(rfq(vendor(1, 'ENDED', '2026-12-27T00:00:00Z')))[0].mailed, true) // 끝난 업무도 보낸 적이 있으면 회신을 볼 수 있음
  const asked = (id: number) => ({ ...vendor(id, 'REPLY_WAIT'), needsBuyerReply: true })
  assert.deepEqual(underway(repliedTo(rfq(asked(1), asked(2)), 'rv1')).map((v) => v.needsReply), [false, true])
})

test('업체마다 초안을 다 써야 결과가 나온 것으로 봄', () => {
  const v = (vendorId: number, ...drafts: [string, string][]) => ({ ...vendor(vendorId, 'DRAFT_APPROVAL_WAIT'), drafts: drafts.map(([kind, status], i) => ({ draftId: `d${i}`, kind, status })) })
  const now = rfq(v(1, ['RFQ_MAIL', 'APPROVAL_WAIT']), v(2, ['RFQ_MAIL', 'DONE'], ['REINQUIRY_MAIL', 'DONE'], ['REINQUIRY_MAIL', 'WRITING']), v(3, ['RFQ_MAIL', 'CLOSED']))
  assert.deepEqual([[1], [1, 2], [1, 3], [1, 4]].map((ids) => written(now, 'RFQ_MAIL', ids)), [true, true, false, false])
  assert.equal(written(now, 'REINQUIRY_MAIL', ['rv2']), false) // 앞서 보낸 재문의를 새 결과로 보지 않음
  assert.equal(written(null, 'RFQ_MAIL', [1]), false)
})

test('고치지 않은 칸은 저장된 값을 보내고, 비운 칸은 비움', () => {
  assert.deepEqual(valuesOf(rfq(vendor(1, 'DRAFT_APPROVAL_WAIT')), {}, now), { deadline: '2027-01-04', deliveryPlace: '아산 1공장', paymentTerms: '' })
  assert.equal(valuesOf(rfq(), { deliveryPlace: '' }, now).deliveryPlace, '')
  assert.equal(valuesOf(rfq(vendor(1, 'DRAFT_APPROVAL_WAIT')), {}, new Date('2027-01-05T00:00:00Z')).deadline, '') // 지난 기한은 다시 쓰지 않음
  assert.equal(valuesOf(rfq(vendor(1, 'SELECTED')), {}, now).deadline, '') // 백엔드가 넣은 기본 기한
  assert.equal(valuesOf(null, {}, now).deadline, '')
})

test('한 곳이라도 보냈으면 구매 조건을 보내지 않음', () => {
  const values = { deadline: '2027-01-04', deliveryPlace: ' 아산 ', paymentTerms: ' ' }
  assert.deepEqual(bodyOf(rfq(vendor(1, 'SELECTED')), [1], values), { vendorIds: [1], replyDeadline: '2027-01-04T23:59:59+09:00', conditions: { deliveryPlace: '아산', paymentTerms: undefined } })
  const sent = rfq(vendor(1, 'SELECTED'), vendor(2, 'REPLY_WAIT', '2026-12-27T00:00:00Z'))
  assert.ok(sentAny(sent))
  assert.ok(!sentAny(rfq(vendor(1, 'DRAFT_APPROVAL_WAIT')))) // 초안만 만든 업체
  assert.ok(!('conditions' in bodyOf(sent, [1], values)))
})

test('접수됐는지 모를 때만 같은 요청으로 다시 확인함', () => {
  for (const code of ['NETWORK', 'UNKNOWN', 23]) assert.equal(rejectedOf({ code, message: '' }).lost, true) // 시간 초과는 code가 숫자임
  assert.deepEqual(rejectedOf({ code: 'VALIDATION_FAILED', message: '기한이 지남' }), { text: '기한이 지남' })
  assert.equal(rejectedOf({ code: 'LINE_CLOSED', message: '' }).lost, undefined)
})
