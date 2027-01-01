import assert from 'node:assert/strict'
import { test } from 'node:test'
import { labelOf, linkedAt, mergeFound, newestFirst, notesOf, receivedOf, sentTo, typeOf, unpicked, type Reply } from './reply.ts'

const linked = { replyType: 'QUOTE', processStatus: 'LINKED', isLate: false, afterHandoff: false }

test('종류를 정하지 못했거나 모르는 종류여도 회신으로 보임', () => {
  assert.deepEqual(['QUESTION', null, 'NEW_TYPE'].map((replyType) => typeOf({ replyType })), ['질문', '회신', '회신'])
})

test('늦은 회신과 업체를 확인하지 못한 회신을 알림', () => {
  assert.deepEqual(notesOf(linked), [])
  assert.match(notesOf({ ...linked, processStatus: 'LINK_WAIT' })[0]!, /확인이 필요/)
  for (const r of [{ ...linked, replyType: null }, { ...linked, processStatus: 'PROCESSING' }]) assert.match(notesOf(r)[0]!, /내용을 확인하고/)
  assert.equal(notesOf({ ...linked, isLate: true, afterHandoff: true }).length, 2)
})

test('같은 날 온 회신도 시각으로 구분됨', () => {
  assert.notEqual(receivedOf('2026-12-28T01:00:00Z'), receivedOf('2026-12-28T05:00:00Z'))
  assert.match(receivedOf('2026-12-27T15:30:00Z'), /12월 28일/)
})

test('시간대 표기가 달라도 새것부터 보임', () => {
  const at = (receivedAt: string) => ({ receivedAt }) as Reply
  assert.deepEqual(newestFirst([at('2026-12-28T01:00:00Z'), at('2026-12-28T09:30:00+09:00'), at('2026-12-28T02:00:00Z')]).map((r) => r.receivedAt.slice(11, 16)), ['02:00', '01:00', '09:30'])
})

test('견적요청과 종류를 모두 골라야 연결함', () => {
  assert.match(unpicked([], 'QUOTE')!, /견적요청/)
  assert.match(unpicked(['rv'], '')!, /종류/)
  assert.equal(unpicked(['rv'], 'QUOTE'), undefined)
})

test('후보를 구매요청 번호와 품목으로 구분하고, 빠진 값도 알림', () => {
  assert.equal(labelOf({ erpPrNo: 'PR-1', snapshot: { itemName: '육각볼트', qty: '100.000', uom: 'EA' } }), 'PR-1 · 육각볼트 · 100 EA')
  assert.equal(labelOf({ erpPrNo: null, snapshot: null }), '구매요청 번호 없음 · 품목명 없음')
})

test('견적요청을 보냈고 끝나지 않은 품목의 업체만 연결할 수 있음', () => {
  const vendor = (rfqVendorId: string, status: string) => ({ rfqVendorId, vendorName: null, status })
  const line = { itemName: '육각볼트', requestedQty: '100.000', requestedUom: 'EA' }
  const found = sentTo({ erpPrNo: 'PR-1', lines: [
    { ...line, rfqVendorStatuses: [vendor('a', 'REPLY_WAIT'), vendor('b', 'NO_REPLY'), vendor('c', 'DRAFT_APPROVAL_WAIT'), vendor('d', 'SEND_RESULT_WAIT'), vendor('e', 'REMOVED'), vendor('g', 'SELECTED'), vendor('h', 'SEND_HOLD')] },
    { ...line, closedAt: '2026-12-28T00:00:00Z', rfqVendorStatuses: [vendor('f', 'REPLY_WAIT')] },
    line, // 요청자 응답에는 업체가 없음
  ] })
  assert.deepEqual(found.map((f) => f.rfqVendorId), ['a', 'b'])
  assert.equal(labelOf(found[0]!.item), 'PR-1 · 육각볼트 · 100 EA')
})

test('다른 번호를 찾아도 고른 업체는 목록에 남고 겹치지 않음', () => {
  const at = (rfqVendorId: string) => ({ rfqVendorId, vendorName: null, item: { erpPrNo: null, snapshot: null } })
  const ids = (...args: Parameters<typeof mergeFound>) => mergeFound(...args).map((f) => f.rfqVendorId)
  assert.deepEqual(ids([at('a'), at('b')], [at('c')], ['a']), ['a', 'c'])
  assert.deepEqual(ids([at('a'), at('b')], [at('a'), at('b')], ['a']), ['a', 'b'])
  assert.deepEqual(ids([at('a')], [], ['a']), ['a'])
})

test('이미 연결된 회신은 아는 업체일 때만 연결된 곳을 알림', () => {
  const known = [{ rfqVendorId: 'rv1', vendorName: '동서볼트', item: { erpPrNo: 'PR-1', snapshot: { itemName: '볼트', qty: '3.000', uom: 'EA' } } }, { rfqVendorId: 'rv2', vendorName: null }]
  assert.match(linkedAt('rv1', known)!, /연결된 곳: 동서볼트 · PR-1 · 볼트 · 3 EA$/)
  assert.match(linkedAt('rv2', known)!, /연결된 곳: 업체명 없음$/)
  assert.deepEqual([linkedAt('rv9', known), linkedAt(null, known), linkedAt(undefined, [])], [undefined, undefined, undefined])
})
