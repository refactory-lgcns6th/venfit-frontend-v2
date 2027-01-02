import assert from 'node:assert/strict'
import { test } from 'node:test'
import { basisOf, changesOf, editOf, goalOf, mailOf, olderOf, proposedOf, rebased, rejectedOf, rowsOf, standingOf, type Target } from './nego.ts'

const target: Target = {
  draftVersionId: 'v2', versionNo: 2, payloadHash: 'h', isFallbackModel: false, status: 'APPROVAL_WAIT', targetAmount: '176000.00', targetDeliveryDate: '2027-01-08', targetLeadDays: null,
  proposed: { targetAmount: '171000.00', targetDeliveryDate: null, targetLeadDays: null }, edited: { targetAmount: '176000.00', targetDeliveryDate: '2027-01-08', targetLeadDays: null }, basis: [], missingInputs: [],
}

test('AI 제안과 담당자가 고친 값을 나눠 보임', () => {
  assert.deepEqual(rowsOf(target), [{ label: '목표 금액', now: '176,000원', proposed: '171,000원', edited: '176,000원' }, { label: '목표 납기', now: '2027년 1월 8일', proposed: '제안 없음', edited: '2027년 1월 8일' }])
  assert.equal(rowsOf({ ...target, edited: null })[0]!.edited, '')
  assert.equal(proposedOf(target), true)
  assert.equal(proposedOf({ proposed: { targetAmount: null, targetDeliveryDate: null, targetLeadDays: null } }), false)
  assert.equal(goalOf({ targetLeadDays: 7 }), '금액 없음 · 7일 안에')
})

test('협상을 시작할 때 만든 빈 판은 이전 목표로 세지 않음', () => {
  const empty = { ...target, draftVersionId: 'v1', targetAmount: null, targetDeliveryDate: null }
  assert.deepEqual(olderOf([target, empty]), [])
  assert.deepEqual(olderOf([target, { ...target, draftVersionId: 'v2' }, { ...empty, targetLeadDays: 7 }, empty]).length, 2)
  assert.deepEqual(olderOf(), [])
})

test('산정 근거를 우리말로 보임', () => {
  assert.deepEqual(basisOf({ basis: [{ type: 'PAST_PRICE', value: '1750.00', source: 'ERP_TRANSACTION' }, { type: 'LEAD_TIME', value: '2027-01-08', source: 'QUOTE_COMPARISON/x' }] }), [
    { label: '과거 단가', value: '1,750원', source: 'ERP 거래 이력' }, { label: '가장 빠른 입고', value: '2027년 1월 8일', source: '견적 비교표' },
  ])
})

test('목표의 상태와 승인할 수 없는 이유를 구분함', () => {
  assert.equal(standingOf(target, true), '승인을 기다리고 있어요.')
  assert.match(standingOf({ ...target, missingInputs: ['targetAmount', 'targetDeliveryDate', 'targetLeadDays'] }, true), /목표 금액, 목표 납기$/)
  assert.match(standingOf({ ...target, isFallbackModel: true }, true), /대체 모델/)
  assert.equal(standingOf({ ...target, isFallbackModel: true, fallbackAckAt: '2026-12-29T00:00:00Z' }, true), '승인을 기다리고 있어요.')
  assert.match(standingOf({ ...target, status: 'DONE' }, true), /^승인한/)
  assert.match(standingOf({ ...target, status: 'DONE' }, false), /^협상이 끝난/)
})

test('바꾼 값만 보냄', () => {
  assert.deepEqual(changesOf(target, editOf(target)), {})
  assert.deepEqual(changesOf(target, { ...editOf(target), amount: '175,000', days: '7' }), { targetAmount: '175000', targetLeadDays: 7 })
})

test('고치는 동안 목표가 바뀌면 손대지 않은 칸만 새 값으로 바꿈', () => {
  const empty = { ...target, targetAmount: null, targetDeliveryDate: null }
  const typed = { ...editOf(empty), days: '7' }
  const merged = rebased(typed, target)
  assert.deepEqual([merged.amount, merged.date, merged.days, merged.base], ['176000', '2027-01-08', '7', 'v2'])
  assert.deepEqual(changesOf(target, merged), { targetLeadDays: 7 })
  assert.deepEqual(changesOf(target, rebased({ ...editOf(empty), amount: '176,000', sent: true }, target)), {}) // 저장된 것을 알 수 있음
})

test('요청이 전해졌는지 모르면 다시 확인하게 함', () => {
  assert.equal(rejectedOf({ code: 'NETWORK', message: '' }).lost, true)
  assert.equal(rejectedOf({ code: 'NO_VALID_QUOTE', message: '' }).lost, undefined)
})

test('승인을 기다리거나 보내는 중인 협상 메일이 있으면 새로 만들지 않음', () => {
  for (const status of [undefined, 'CLOSED', 'WRITING', 'DONE']) assert.ok(mailOf(status).make)
  for (const status of ['APPROVAL_WAIT', 'LEGAL_REVIEW', 'ACK_WAIT', 'EXECUTING']) assert.equal(mailOf(status).make, undefined)
  assert.match(mailOf('DONE').text!, /보냈어요/)
  assert.match(mailOf('EXECUTING').text!, /발송 결과/)
})
