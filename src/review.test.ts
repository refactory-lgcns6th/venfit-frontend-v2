import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankedOf, rankingOf, refusedOf, unrankedOf, type ReviewRow } from './review.ts'

const row = (vendorName: string, more: Partial<ReviewRow> = {}): ReviewRow => ({ quoteComparisonRowId: vendorName, rfqVendorId: vendorName, vendorName, inclusion: 'INCLUDED', ...more })

test('순위대로 보여 주고 순위가 같으면 공동으로 표시함', () => {
  const rows = [
    row('다', { rank: 3, finalAmount: '200000.00', expectedArrivalDate: '2027-01-18', meetsRequestedDate: false }), row('나', { rank: 1, reason: '금액이 낮음' }), row('가', { rank: 1 }), row('라'),
  ]
  assert.deepEqual(rankedOf(rows).map((r) => `${r.rank} ${r.name}`), ['공동 1순위 나', '공동 1순위 가', '3순위 다'])
  const { amount, arrival, meets } = rankedOf(rows)[2]
  assert.deepEqual([amount, arrival, meets], ['200,000원', '2027년 1월 18일', '희망 입고일보다 늦어요'])
  assert.deepEqual([rankedOf(rows)[0].amount, rankedOf(rows)[0].arrival], ['확인 안 됨', '확인 안 됨'])
  assert.equal(rankedOf(rows)[0].reason, '금액이 낮음')
})

test('순위에 없는 업체는 이유를 붙임', () => {
  assert.deepEqual(unrankedOf([row('가', { rank: 1 }), row('나'), row('다', { inclusion: 'HOLD', inclusionReason: '견적 없는 회신' }), row('라', { inclusion: 'NO_REPLY' })]), ['나 (필수 조건을 충족하지 못함)', '다 (견적 없는 회신)', '라 (회신 없음)'])
})

test('순위 기준과 거절 이유를 구분함', () => {
  assert.equal(new Set(['BASE', 'PRICE_FIRST', 'LEAD_TIME_FIRST'].map((rankingBasis) => rankingOf({ rankingBasis }))).size, 3)
  assert.match(refusedOf({ code: 'NEGOTIATION_NOT_CLOSED', message: '서버' }), /^협상이 끝나지 않은/)
  assert.equal(refusedOf({ code: 'UNKNOWN', message: '서버' }), '서버')
})
