import assert from 'node:assert/strict'
import { test } from 'node:test'
import { qtyText, savedOf } from './consent.ts'

test('모르는 수량과 단위는 확인이 필요하다고 표시함', () => {
  assert.equal(qtyText({ requestedQty: '1200.000', requestedUom: 'EA' }), '1,200 EA')
  assert.equal(qtyText({ requestedQty: 100, requestedUom: null }), '100 (단위 확인 필요)')
  assert.equal(qtyText({ requestedQty: null, requestedUom: 'BOX' }), '수량 확인 필요 (단위 BOX)')
  assert.equal(qtyText({ requestedQty: null, requestedUom: null }), '수량과 단위 확인 필요')
})

test('동의하면 저장될 규격과 빠진 항목을 보여 주고, 두 값이 없으면 아무것도 더하지 않음', () => {
  const specs = { category: ['볼트'], specList: [{ specName: '길이', unit: 'mm', value: 30 }] }
  assert.deepEqual(savedOf({ specs, missingFields: ['specs', 'requestedQty', 'requestedDeliveryDate'] }), ['규격: 길이 30mm · 확인 필요', '더 필요한 항목: 희망 입고일'])
  assert.deepEqual(savedOf({ specs }), ['규격: 길이 30mm'])
  assert.deepEqual(savedOf({ missingFields: ['specs'] }), ['규격: 확인 필요'])
  assert.deepEqual([savedOf({}), savedOf({ specs: null, missingFields: null }), savedOf({ missingFields: ['requestedQty', 'requestedUom'] })], [[], [], []])
})

test('형식이 틀린 규격과 빠진 항목이 와도 멈추지 않고, 규격은 받은 그대로 보여 줌', () => {
  assert.deepEqual(savedOf({ specs: { specList: [null] }, missingFields: 'specs' as never }), ['규격: {"specList":[null]}'])
  assert.deepEqual(savedOf({ specs: { specList: [{ value: 1 }] }, missingFields: [null] as never }), ['규격: {"specList":[{"value":1}]}'])
})
