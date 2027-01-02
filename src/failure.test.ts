import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterLoad, afterLoadError, afterResumeError, afterSendError } from './failure.ts'

const error = (code: string) => ({ code, message: '오류 문구' })

test('없거나 보존 기간이 지난 대화는 닫고, 그 밖의 실패는 다시 불러올 수 있음', () => {
  assert.match(afterLoadError(error('NOT_FOUND')).text, /찾을 수 없어요/)
  assert.match(afterLoadError(error('RETENTION_EXPIRED')).text, /보존 기간/)
  for (const code of ['NOT_FOUND', 'RETENTION_EXPIRED']) {
    const { phase, again } = afterLoadError(error(code))
    assert.deepEqual({ phase, again }, { phase: 'closed', again: undefined })
  }
  assert.deepEqual(afterLoadError(error('NETWORK')), { phase: 'failed', text: '오류 문구', again: 'reload' })
})

test('잠깐의 장애만 다시 보낼 수 있고, 답변 도중에 끊기면 다시 불러옴', () => {
  for (const code of ['NETWORK', 'UNKNOWN', 'NETWORK_NOT_ALLOWED', 'CUT', 'ERP_UNAVAILABLE', 'POLICY_UNAVAILABLE']) assert.equal(afterSendError(error(code)).again, 'resend', code)
  for (const code of ['USAGE_LIMIT_REACHED', 'FORBIDDEN', 'IDEMPOTENCY_CONFLICT']) assert.deepEqual(afterSendError(error(code)), { phase: 'idle', text: '오류 문구', again: undefined }, code)
  assert.equal(afterSendError().again, 'reload')
})

test('끝난 대화에 보내면 입력창을 닫음', () => {
  for (const code of ['SESSION_READ_ONLY', 'RETENTION_EXPIRED']) assert.deepEqual(afterSendError(error(code)), { phase: 'closed', text: '오류 문구' }, code)
})

test('이어 쓸 수 있는 대화에만 이어쓰기를 두고, 답변이 없으면 다시 불러오기도 둠', () => {
  const at = (role: string, isReadOnly: boolean, resumable: boolean, readOnlyReason: string | null = null) => afterLoad({ isReadOnly, readOnlyReason, resumable, messages: [{ role }] as Parameters<typeof afterLoad>[0]['messages'] })
  assert.equal(at('ASSISTANT', false, false), undefined)
  assert.deepEqual([at('ASSISTANT', false, true), at('USER', false, true), at('USER', false, false)].map((a) => [a!.info, a!.again]), [[true, ['resume']], [undefined, ['reload', 'resume']], [undefined, ['reload']]])
  assert.deepEqual([at('USER', true, true)!.again, at('USER', true, false)!.again], [['resume'], []])
  assert.match(at('USER', true, true)!.text, /이어쓰기를 누르면/)
  assert.match(at('USER', true, false)!.text, /새 대화에서/)
  assert.equal(at('USER', true, true, '서버가 준 이유')!.text, '서버가 준 이유')
})

test('이어 쓸 수 없다고 하면 대화를 다시 확인하고, 볼 수 없거나 권한이 없으면 다시 시도하지 않음', () => {
  assert.equal(afterResumeError(error('NOT_RESUMABLE')).again, 'reload')
  assert.deepEqual(afterResumeError(error('FORBIDDEN')), { text: '오류 문구', again: undefined })
  for (const code of ['NOT_FOUND', 'RETENTION_EXPIRED']) assert.deepEqual(afterResumeError(error(code)), { text: afterLoadError(error(code)).text, closed: true }, code)
  for (const code of ['NETWORK', 'UNKNOWN', 'NETWORK_NOT_ALLOWED', 'POLICY_UNAVAILABLE']) assert.deepEqual(afterResumeError(error(code)), { text: '오류 문구', again: 'resume' }, code)
})
