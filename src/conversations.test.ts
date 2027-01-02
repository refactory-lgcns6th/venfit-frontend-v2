import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDone, linkNote, linkOf, merge, newRow, noteOf, paramsOf, onlyPrOf, prOf, refreshed, titleOf, type ConversationSummary } from './conversations.ts'

const c = (o: Partial<ConversationSummary>): ConversationSummary =>
  ({ conversationId: 'a', lastActiveAt: '2026-12-27T00:00:00Z', isReadOnly: false, linkStatus: 'BEFORE_REGISTRATION', prNos: [], items: [], hasActiveWork: false, ...o })

test('품목과 PR 번호가 없는 대화도 이름과 상태가 있음', () => {
  assert.equal(titleOf(c({})), '새 대화')
  assert.equal(linkOf(c({})), '등록 전')
  assert.equal(titleOf(c({ items: [{ itemCode: '1', itemName: '볼트' }, { itemCode: null, itemName: '너트' }] })), '볼트 외 1개')
  assert.equal(prOf(c({ prNos: ['PR-1', 'PR-2'] })), 'PR-1 외 1건')
  assert.equal(linkOf(c({ prNos: ['PR-1'], linkStatus: 'LINKED' })), undefined)
  assert.equal(linkOf(c({ prNos: ['PR-1'], linkStatus: 'UNVERIFIED' })), '연결 미확인')
  assert.equal(titleOf(c({ linkStatus: 'ITEM_UNIDENTIFIED' })), '품목 미확인 대화')
})

test('업무가 모두 끝났거나 읽기 전용이면 끝난 대화로 봄', () => {
  assert.equal(isDone(c({})), false) // 등록 전
  assert.equal(isDone(c({ linkStatus: 'LINKED', hasActiveWork: true })), false)
  assert.equal(isDone(c({ linkStatus: 'LINKED' })), true)
  assert.equal(isDone(c({ isReadOnly: true })), true)
  assert.equal(isDone(c({ linkStatus: 'UNVERIFIED' })), false) // 등록 결과를 아직 모름
})

test('다시 받은 대화로 바꾸고 최근 순으로 둠', () => {
  const old = [c({ conversationId: 'a' }), c({ conversationId: 'b', lastActiveAt: '2026-12-26T00:00:00Z' })]
  const next = merge([c({ conversationId: 'b', lastActiveAt: '2026-12-28T00:00:00Z', prNos: ['PR-1'] })], old)
  assert.deepEqual(next.map((x) => [x.conversationId, x.prNos.length]), [['b', 1], ['a', 0]])
})

test('늦게 온 옛 응답은 버리고 임시 행은 서버 행으로 바꿈', () => {
  const stale = c({ lastActiveAt: '2026-12-20T00:00:00Z', prNos: ['PR-1'] })
  assert.deepEqual(merge([stale], [c({})]), [c({})])
  assert.deepEqual(merge([stale], [c({ temporary: true })]), [stale])
})

test('찾는 조건과 이어 받을 자리를 함께 보냄', () => {
  assert.equal(String(paramsOf(null)), '')
  assert.equal(String(paramsOf(null, 'c1')), 'cursor=c1')
  assert.deepEqual(Object.fromEntries(paramsOf({ field: 'prNo', text: 'PR-1' }, 'c1')), { prNo: 'PR-1', cursor: 'c1' })
})

test('없음, 찾은 결과 없음, 일부 실패, 전체 실패를 나눠 안내함', () => {
  const note = (o: Partial<Parameters<typeof noteOf>[0]>) => noteOf({ phase: 'idle', count: 0, partial: false, searching: false, error: '오류 문구', ...o })
  assert.equal(note({}), '아직 대화가 없어요.')
  assert.equal(note({ searching: true }), '찾은 대화가 없어요.')
  for (const o of [{}, { count: 3 }, { searching: true }]) assert.equal(note({ ...o, partial: true }), '일부 대화를 불러오지 못했어요.')
  assert.equal(note({ phase: 'failed', count: 3, partial: true }), '오류 문구')
  assert.equal(note({ phase: 'loading' }), '불러오는 중이에요.')
  assert.deepEqual([note({ count: 3 }), note({ phase: 'loading', count: 3 })], [undefined, undefined])
})

test('새 대화는 컴퓨터 시계가 늦어도 맨 위에 있고, 서버 행을 받으면 최근 순으로 돌아감', () => {
  const rows = merge([newRow('new', new Date('2026-12-26T23:50:00Z'))], [c({})])
  assert.deepEqual(rows.map((r) => r.conversationId), ['new', 'a'])
  assert.deepEqual(refreshed([c({ conversationId: 'new', lastActiveAt: '2026-12-26T23:59:00Z' })], rows, false).map((r) => r.conversationId), ['a', 'new'])
})

test('찾는 중에 다시 받으면 보이는 행의 내용만 바꿈', () => {
  const next = refreshed([c({ prNos: ['PR-1'] }), c({ conversationId: 'b' })], [c({})], true)
  assert.deepEqual(next.map((r) => [r.conversationId, r.prNos.length]), [['a', 1]])
})

test('구매요청 하나와 이어진 대화일 때만 PR 번호를 하나로 봄', () => {
  assert.equal(onlyPrOf(c({ linkStatus: 'LINKED', prNos: ['PR-1'] })), 'PR-1')
  for (const other of [c({ linkStatus: 'LINKED', prNos: ['PR-1', 'PR-2'] }), c({ linkStatus: 'UNVERIFIED', prNos: ['PR-1'] }), c({}), null, undefined]) assert.equal(onlyPrOf(other), undefined)
})

test('구매요청 하나와 이어지지 않은 까닭을 알림', () => {
  const one = c({ prNos: ['PR-1'], linkStatus: 'LINKED' })
  assert.deepEqual([linkNote(one, true), linkNote(one, false), linkNote(c({}), false)], [undefined, undefined, undefined])
  assert.match(linkNote(c({ ...one, linkStatus: 'UNVERIFIED' }), true)!, /^이어진 구매요청을 확인하지 못해 .+ 열 수 없어요/)
  assert.match(linkNote(c({ ...one, prNos: ['PR-1', 'PR-2'] }), true)!, /^구매요청이 여러 건이라/)
  assert.equal(linkNote(c({ linkStatus: 'UNVERIFIED' }), false), '이어진 구매요청을 확인하지 못했어요.')
})
