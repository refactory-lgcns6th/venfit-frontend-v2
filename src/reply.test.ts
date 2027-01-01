import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newestFirst, notesOf, receivedOf, typeOf, type Reply } from './reply.ts'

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
