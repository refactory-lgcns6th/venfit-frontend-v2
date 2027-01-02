import assert from 'node:assert/strict'
import { test } from 'node:test'
import { doneOf, heldBy, isHold, pathOf, pressable, readHolds, type HoldAction, type HoldRecord } from './hold.ts'

const record = (kind: string, minute: number, purchaseRequestLineId?: string): HoldRecord => ({ kind, purchaseRequestLineId, createdAt: `2027-01-02T01:0${minute}:00Z`, actorKind: 'USER', actor: 'E2001', detail: { reason: `사유 ${minute}` } })

test('범위에 따라 품목과 구매요청 API를 나눠 부름', () => {
  assert.equal(pathOf({ target: 'a/1', scope: 'LINE' }, 'HOLD'), '/purchase-request-lines/a%2F1/hold')
  assert.equal(pathOf({ target: 'p', scope: 'PR' }, 'RESUME'), '/purchase-requests/p/resume')
})

test('범위나 대상을 모르면 버튼을 만들지 않음', () => {
  assert.equal(isHold({ type: 'HOLD', target: 'a', scope: 'PR' }), true)
  assert.equal(isHold({ type: 'HOLD', target: 'a' }), false)
  assert.equal(isHold({ type: 'HOLD', target: { id: 'a' }, scope: 'LINE' }), false)
  assert.equal(isHold({ type: 'SUBMIT', target: 'a', scope: 'PR' }), false)
})

test('한 답변에 다른 품목이 둘 이상이면 품목 버튼을 만들지 않음', () => {
  const a: HoldAction = { type: 'HOLD', target: 'a', scope: 'LINE' }
  const pr: HoldAction = { type: 'HOLD', target: 'p', scope: 'PR' }
  assert.deepEqual(pressable([a, pr]), [a, pr])
  assert.deepEqual(pressable([a, { ...a, target: 'b' }, pr]), [pr])
})

test('품목과 구매요청 전체의 보류를 따로 봄', () => {
  const records = [record('HOLD', 1, 'a'), record('HOLD', 2), record('RESUME', 3)]
  assert.equal(heldBy(records, 'a')?.detail?.reason, '사유 1')
  assert.equal(heldBy(records), undefined)
  assert.equal(heldBy([]), undefined)
})

test('늦은 조회보다 방금 처리한 결과가 먼저이고, 그 뒤의 기록이 오면 그 기록을 따름', () => {
  assert.equal(heldBy([record('HOLD', 1, 'a')], 'a', record('RESUME', 2, 'a')), undefined)
  assert.equal(heldBy([], 'a', record('HOLD', 2, 'a'))?.detail?.reason, '사유 2')
  assert.equal(heldBy([record('RESUME', 3, 'a')], 'a', record('HOLD', 2, 'a')), undefined)
})

test('재개한 뒤 다시 승인할 건이 있으면 알림', () => {
  assert.equal(doneOf({ type: 'HOLD', target: 'a', scope: 'LINE' }), '이 품목을 보류했어요.')
  assert.equal(doneOf({ type: 'RESUME', target: 'p', scope: 'PR' }, 2), '구매요청 전체를 재개했어요. 그사이 내용이 바뀐 2건은 다시 승인해야 진행돼요.')
})

test('보류와 재개 기록을 끝까지 읽고, 일부만 오면 알 수 없다고 봄', async (t) => {
  const asked: string[] = []
  let partial = false
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url)
    const kind = url.includes('kind=HOLD') ? 'HOLD' : 'RESUME'
    return Response.json({ data: [record(kind, url.includes('cursor') ? 1 : 2)], meta: { nextCursor: kind === 'HOLD' && !url.includes('cursor') ? '2' : null, partial } })
  })
  const read = () => readHolds('p', 'a', new AbortController().signal)
  assert.deepEqual((await read()).map((r) => r.kind), ['HOLD', 'HOLD', 'RESUME'])
  assert.ok(asked.every((url) => url.includes('/purchase-requests/p/audit-trail?purchaseRequestLineId=a&')))
  partial = true
  await assert.rejects(read(), { code: 'UNKNOWN' })
})
