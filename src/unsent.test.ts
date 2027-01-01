import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { clearUnsent, dropSending, dropSendingSoon, holdSending, keepUnsent, moveUnsent, restoreSending, unsentOf } from './unsent.ts'

beforeEach(() => {
  const saved = new Map<string, string>()
  globalThis.sessionStorage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
    clear: () => saved.clear(),
  } as Storage
})

test('쓰던 글은 사람과 대화마다 따로 남음', () => {
  keepUnsent('E1', undefined, '새 글')
  keepUnsent('E1', 'c1', '이어 쓰던 글')
  assert.equal(unsentOf('E1'), '새 글')
  assert.equal(unsentOf('E1', 'c1'), '이어 쓰던 글')
  assert.equal(unsentOf('E2'), '')
  keepUnsent('E1', 'c1', '')
  assert.equal(unsentOf('E1', 'c1'), '')
})

test('새 대화가 생기면 쓰던 글이 그 대화로 옮겨 감', () => {
  keepUnsent('E1', undefined, '다음 질문')
  moveUnsent('E1', 'c1')
  assert.equal(unsentOf('E1'), '')
  assert.equal(unsentOf('E1', 'c1'), '다음 질문')
})

test('서버가 받기 전의 글만, 그사이 쓴 글 앞에 한 번 되돌림', () => {
  holdSending('E1', 'c1', '보낸 글')
  keepUnsent('E1', 'c1', '다음 글')
  restoreSending()
  restoreSending()
  assert.equal(unsentOf('E1', 'c1'), '보낸 글\n다음 글')

  holdSending('E1', 'c2', '받은 글')
  dropSending()
  restoreSending()
  assert.equal(unsentOf('E1', 'c2'), '')
})

test('화면을 떠나면 보내던 글을 잠시만 들고 있고, 그 뒤에 보낸 글은 건드리지 않음', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  holdSending('E1', 'c1', '옮기기 전 글')
  dropSendingSoon()
  mock.timers.tick(10_000)
  restoreSending()
  assert.equal(unsentOf('E1', 'c1'), '')

  holdSending('E1', 'c1', '옮기기 전 글')
  dropSendingSoon()
  holdSending('E1', 'c2', '새로 보낸 글')
  mock.timers.tick(10_000)
  restoreSending()
  assert.equal(unsentOf('E1', 'c2'), '새로 보낸 글')
  mock.timers.reset()
})

// 로그아웃 뒤에는 저장하지 않으므로 맨 끝에 둠
test('로그아웃하면 보내던 글도 남지 않음', () => {
  keepUnsent('E1', undefined, '쓰던 글')
  holdSending('E1', undefined, '보낸 글')
  clearUnsent()
  restoreSending()
  keepUnsent('E1', undefined, '늦게 되돌린 글')
  assert.equal(unsentOf('E1'), '')
})
