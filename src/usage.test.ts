import assert from 'node:assert/strict'
import { test } from 'node:test'
import { usageOf, type Usage } from './usage.ts'

const usage: Usage = {
  perModel: [
    { modelId: 'a', callCount: 1200, inputTokens: 30000, outputTokens: 4210, costUsd: '0.0042', limitReachedAt: '2020-12-30T01:00:00Z' },
    { modelId: 'b', callCount: 1, inputTokens: 10, outputTokens: 5, costUsd: null },
  ],
  totalCostUsd: 0.5,
  limits: { perModel: { a: { calls: 1200, tokens: 50000, costUsd: '1' } }, totalCostUsd: '3' },
  metadataCalls: [{ purchaseRequestLineId: 'l1', used: 2, limit: 3 }],
  stopped: true,
  stopReason: 'MODEL_CALL_LIMIT',
}

test('쓴 양을 한도와 함께 보이고, 한도가 없거나 비용을 모르면 지어내지 않음', () => {
  const { stop, total, searched, models: [a, b] } = usageOf(usage, 'l1')
  assert.equal(stop, '모델 호출 수가 한도에 닿아 AI 작업을 멈췄어요.')
  assert.equal(total, '$0.50 / 한도 $3.00')
  assert.equal(searched, '2회 / 한도 3회')
  assert.deepEqual(a, { id: 'a', reached: '2020년 12월 30일에 한도에 닿음', calls: '1,200회 / 한도 1,200회', tokens: '34,210 / 한도 50,000', split: '입력 30,000 · 출력 4,210', cost: '$0.0042 / 한도 $1.00' })
  assert.deepEqual([b.reached, b.calls, b.tokens, b.cost], [undefined, '1회', '15', '확인 안 됨'])
})

test('한도를 정하지 않았으면 쓴 양만 보임', () => {
  for (const limits of [null, {}]) {
    const { total, searched, models: [a] } = usageOf({ ...usage, limits, metadataCalls: [{ purchaseRequestLineId: 'l1', used: 2, limit: null }] }, 'l1')
    assert.deepEqual([total, searched, a.calls, a.tokens, a.cost], ['$0.50', '2회', '1,200회', '34,210', '$0.0042'])
  }
})

test('한도가 일부만 있으면 있는 것만 붙이고, 0도 한도로 보임', () => {
  const shown = (a: object, limit: number | null = 3) => {
    const { searched, models: [m] } = usageOf({ ...usage, limits: { perModel: { a } }, metadataCalls: [{ purchaseRequestLineId: 'l1', used: 2, limit }] }, 'l1')
    return [m.calls, m.tokens, m.cost, searched]
  }
  assert.deepEqual(shown({ tokens: 50000, costUsd: '1' }), ['1,200회', '34,210 / 한도 50,000', '$0.0042 / 한도 $1.00', '2회 / 한도 3회'])
  assert.deepEqual(shown({ calls: 1200, tokens: null, costUsd: '1' }), ['1,200회 / 한도 1,200회', '34,210', '$0.0042 / 한도 $1.00', '2회 / 한도 3회'])
  assert.deepEqual(shown({ calls: 0, tokens: 0 }, 0), ['1,200회 / 한도 0회', '34,210 / 한도 0', '$0.0042', '2회 / 한도 0회'])
})

test('다른 품목의 조사 횟수는 쓰지 않고, 모르는 중단 사유도 멈춘 것은 알림', () => {
  assert.equal(usageOf(usage, 'l2').searched, undefined)
  assert.equal(usageOf({ ...usage, stopReason: 'NEW' }, 'l1').stop, 'AI 작업이 멈춰 있어요.')
  assert.equal(usageOf({ ...usage, stopped: false, stopReason: null }, 'l1').stop, undefined)
})
