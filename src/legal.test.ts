import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factsOf, legalOf, legalRefusedOf, ratingOf, type Review } from './legal.ts'

const review: Review = { reviewRating: 'RISK', reasonText: '사유', requiresRiskAck: true, facts: [], missingInfo: [], legalRefs: [] }
const of = (status: string, legalReview: Review | null = null, priceCutRequested = true) => legalOf({ status, legalReview, priceCutRequested })

test('단가를 낮춰 달라는 메일만 검토하고, 사유를 확인해야 하는 결과와 다시 검토할 수 있는 때를 가림', () => {
  assert.equal(of('APPROVAL_WAIT', null, false).shown, false)
  assert.equal(of('CLOSED').shown, false)
  assert.equal(of('DONE', review).shown, true)
  assert.deepEqual([of('APPROVAL_WAIT').asking, of('APPROVAL_WAIT').elsewhere], [true, false])
  assert.equal(of('LEGAL_REVIEW').elsewhere, true)
  assert.deepEqual([of('ACK_WAIT', review).needsAck, of('ACK_WAIT', review).acked], [true, false])
  assert.deepEqual([of('APPROVAL_WAIT', review).needsAck, of('APPROVAL_WAIT', review).acked, of('APPROVAL_WAIT', review).asking], [false, true, false])
  assert.equal(of('APPROVAL_WAIT', { ...review, reviewRating: 'OK', requiresRiskAck: false }).acked, false)
  assert.deepEqual([of('APPROVAL_WAIT'), of('APPROVAL_WAIT', review), of('ACK_WAIT', review), of('DONE', review), of('APPROVAL_WAIT', review, false)].map((x) => x.again), [false, true, true, false, false])
})

test('결과와 거래 내용을 읽을 수 있는 말로 바꿈', () => {
  assert.equal(ratingOf({ reviewRating: 'UNDETERMINED' }).text, '근거가 부족해 판단하지 못했어요')
  assert.equal(ratingOf({ reviewRating: 'NEW' }).text, '확인 안 됨')
  assert.deepEqual(factsOf([{ name: 'targetAmount', value: '180000.00' }, { name: 'targetDeliveryDate', value: '2027-01-15' }, { name: 'quotedQty', value: '100.000' }, { name: 'paymentTerms', value: '월말' }]).map((f) => `${f.label} ${f.value}`), ['목표 금액 180,000원', '목표 납기일 2027년 1월 15일', '수량 100', '결제 조건 월말'])
})

test('검토 요청이 전해졌는지 모르면 다시 확인하게 하고, 거절됐으면 사유를 알림', () => {
  for (const code of ['NETWORK', 'UNKNOWN', 23]) assert.deepEqual([legalRefusedOf({ code, message: '' }).lost, legalRefusedOf({ code, message: '' }).recheck], [true, true])
  assert.deepEqual(legalRefusedOf({ code: 'VERSION_MISMATCH', message: '서버 문장' }), { text: '그사이 메일이 바뀌었어요. 지금 내용을 확인해 주세요.' })
  assert.deepEqual(legalRefusedOf({ code: 'BUYER_HOLD', message: '서버 문장' }), { text: '서버 문장' })
})
