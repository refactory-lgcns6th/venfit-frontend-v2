import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cursorAfter, isMany, lineOf, merge, noteOf, ownOf, resultOf, searchOf, stack, titleOf, type Notification } from './notifications.ts'

const n = (o: Partial<Notification>): Notification => ({ notificationId: 'a', kind: 'NEW_PR', message: '', createdAt: '2026-12-27T00:00:00Z', ...o })

test('새 알림을 최근 순으로 합침', () => {
  const rows = merge([n({ notificationId: 'b', createdAt: '2026-12-27T01:00:00Z' })], [n({})])
  assert.deepEqual(rows.map((r) => r.notificationId), ['b', 'a'])
})

test('읽은 알림은 늦게 온 응답으로 되돌아가지 않음', () => {
  assert.equal(merge([n({ readAt: null })], [n({ readAt: '2026-12-27T02:00:00Z' })])[0].readAt, '2026-12-27T02:00:00Z')
})

test('모르는 종류도 이름이 있음', () => {
  assert.equal(titleOf(n({ kind: 'NEW_KIND' })), '알림')
})

test('이어 받을 자리를 정함', () => {
  assert.equal(cursorAfter(null, '', 'n20', false), 'n20') // 처음
  assert.equal(cursorAfter('n40', '', 'n20', true), 'n40') // 이어지는 새 첫 쪽
  assert.equal(cursorAfter('n40', '', 'n20', false), 'n20') // 끊긴 동안 많이 옴
  assert.equal(cursorAfter('n20', 'n20', 'n40', true), 'n40') // 더 보기
  assert.equal(cursorAfter('new', 'n20', 'n40', true), 'new') // 더 보기를 기다리는 사이 자리가 바뀜
})

test('새 알림은 뒤에 붙고, 누르려는 동안에는 있던 것을 밀어내지 않음', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((notificationId) => n({ notificationId }))
  const ids = (rows: Notification[]) => rows.map((r) => r.notificationId).join('')
  assert.equal(ids(stack([a], [c, b], false)), 'abc')
  assert.equal(ids(stack([a, b], [d, c], false)), 'bcd')
  assert.equal(ids(stack([a, b], [d, c], true)), 'abc')
})

test('여러 품목의 신규 구매요청만 대화 하나로 열지 않음', () => {
  const targetRef = { purchaseRequestLineIds: ['l1', 'l2'] }
  assert.equal(isMany(n({ targetRef })), true)
  for (const other of [{ targetRef: { purchaseRequestLineIds: ['l1'] } }, { targetRef: null }, { targetRef, kind: 'HUMAN_REVIEW' }]) assert.equal(isMany(n(other)), false)
})

test('알림이 한 품목을 가리킬 때만 그 품목의 대화를 찾음', () => {
  const pr = { erpPrNo: 'PR-1', lines: [{ purchaseRequestLineId: 'l1', erpItemCode: 'A-1', itemName: '볼트' }, { purchaseRequestLineId: 'l2', erpItemCode: null, itemName: '너트' }] }
  const of = (...ids: string[]) => searchOf(lineOf({ targetRef: { purchaseRequestLineIds: ids } }), pr)
  assert.deepEqual(of('l1'), { prNo: 'PR-1', itemName: '볼트', itemCode: 'A-1' })
  assert.deepEqual(of('l2'), { prNo: 'PR-1', itemName: '너트' })
  assert.deepEqual([of('l1', 'l2'), of('l9'), searchOf(lineOf({ targetRef: {} }), pr), searchOf(lineOf({}), pr)], Array(4).fill({ prNo: 'PR-1' }))
})

test('이름이 겹쳐 대화가 여러 개면 알림의 품목행과 같은 대화 하나만 고름', () => {
  const read = (...ids: string[]) => ({ status: 'fulfilled' as const, value: { currentStatus: ids.map((purchaseRequestLineId) => ({ purchaseRequestLineId })) } })
  const failed = { status: 'rejected' as const, reason: null }
  assert.equal(ownOf(['a', 'b'], [read('l1'), read('l2')], 'l2'), 'b')
  assert.equal(ownOf(['a', 'b'], [failed, read('l2')], 'l2'), 'b')
  assert.equal(ownOf(['a', 'b'], [read('l2', 'l1'), read('l3')], 'l2'), undefined) // 여러 품목의 대화는 고르지 않음
  assert.equal(ownOf(['a', 'b'], [read('l2'), read('l2')], 'l2'), undefined)
})

test('알림 없음, 일부 실패, 전체 실패를 나눠 안내함', () => {
  assert.equal(noteOf('idle', 0, null), '아직 알림이 없어요.')
  for (const count of [0, 3]) assert.equal(noteOf('idle', count, ''), '일부 알림을 불러오지 못했어요.')
  assert.equal(noteOf('failed', 3, ''), '알림을 불러오지 못했어요.')
  assert.equal(noteOf('idle', 3, null), undefined)
})

test('찾은 대화가 하나로 정해질 때만 열고, 아니면 이유를 나눠 안내함', () => {
  const page = (ids: string[], partial = false) => ({ items: ids.map((conversationId) => ({ conversationId })), partial })
  const read = (id: string) => ({ status: 'fulfilled' as const, value: { currentStatus: [{ purchaseRequestLineId: id }] } })
  const note = (...args: Parameters<typeof resultOf>) => { const r = resultOf(...args); return 'note' in r ? r.note : `열림 ${r.open}` }
  assert.deepEqual(resultOf('PR-1', 'l1', page(['a'])), { open: 'a' })
  assert.deepEqual(resultOf('PR-1', 'l2', page(['a', 'b']), [read('l1'), read('l2')]), { open: 'b' })
  assert.match(note('PR-1'), /품목이 여러 개/)
  assert.match(note('PR-1', undefined, page(['a', 'b'])), /대화가 여러 개/)
  assert.match(note('PR-1', 'l9', page(['a', 'b']), [read('l1'), read('l2')]), /대화가 여러 개/)
  assert.match(note('PR-1', 'l1', page([])), /찾지 못했어요/)
  for (const ids of [[], ['a'], ['a', 'b']]) assert.match(note('PR-1', 'l1', page(ids, true)), /일부 불러오지 못했어요/)
})
