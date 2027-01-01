import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDone, linkOf, merge, prOf, titleOf, whenOf, type ConversationSummary } from './conversations.ts'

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

test('날짜는 한국 시간으로 나눔', () => {
  const now = new Date('2026-12-26T16:00:00Z') // 한국 27일 새벽 1시
  assert.match(whenOf('2026-12-26T15:30:00Z', now), /12:30/)
  assert.equal(whenOf('2026-12-26T14:30:00Z', now), '12월 26일')
  assert.match(whenOf('2025-12-26T14:30:00Z', now), /2025/)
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
