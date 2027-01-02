import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterOf, changesOf, undecidedOf } from './after.ts'

test('바뀐 값을 앞선 값과 함께 읽기 쉽게 보임', () => {
  assert.deepEqual(changesOf({ prevQuoteId: 'p', changes: [
    { name: 'finalAmount', previousValue: '208000.00', value: '200000.00' },
    { name: 'validUntil', previousValue: null, value: '2027-02-28' },
    { name: 'leadTimeDays', previousValue: 14, value: 10 },
  ] }), ['최종 금액: 208,000원 → 200,000원', '유효기한: 없음 → 2027년 2월 28일', '납기 일수: 14일 → 10일'])
})

test('앞선 견적이 없는 것과 바뀐 값을 모르는 것을 구분함', () => {
  assert.match(changesOf({ prevQuoteId: null, changes: [] })[0], /처음 받은/)
  assert.match(changesOf({ prevQuoteId: 'p', changes: [] })[0], /아직 확인되지 않았어요/)
})

test('보내지 않기로 한 견적과 아직 정하지 않은 견적을 구분함', () => {
  assert.match(afterOf({ rehandoffDecision: 'KEEP' }), /보내지 않기로/)
  assert.match(afterOf({}), /아직 ERP에 보내지 않은/)
})

test('응답을 잃으면 저장하지 않았다고 하지 않음', () => {
  assert.match(undecidedOf({ code: 'NETWORK', message: 'x' }), /확인하지 못했어요/)
  assert.match(undecidedOf({ code: 'NO_VALID_QUOTE', message: 'x' }), /저장하지 않았어요/)
})

test('바뀐 값은 항목에 맞는 단위와 이름으로 보임', () => {
  const change = (name: string, previousValue: string | number, value: string | number) => changesOf({ prevQuoteId: 'q', changes: [{ name, previousValue, value }] })[0]
  assert.equal(change('leadTimeBasis', 'CALENDAR_DAYS', 'BUSINESS_DAYS'), '영업일·달력일: 달력일 → 영업일')
  assert.equal(change('moq', '1000.000', '500.000'), '최소 주문: 1,000 → 500')
})
