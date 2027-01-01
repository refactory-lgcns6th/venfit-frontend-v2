import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterLoadError, afterSendError } from './failure.ts'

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
