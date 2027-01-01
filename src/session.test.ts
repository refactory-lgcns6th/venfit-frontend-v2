import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterLogoutError, afterMe, afterMeError } from './session.ts'

const me = { empNo: 'E1', displayName: '한지산', roles: ['BUYER' as const], erpScopes: [] }
const error = (code: string) => ({ code, message: '오류 문구' })

test('역할이 있어야 벤핏 화면이 열림', () => {
  assert.deepEqual(afterMe(me), { at: 'in', me })
  assert.deepEqual(afterMe({ ...me, roles: [] }), { at: 'no-role' })
})

test('내 정보 조회 실패는 로그인 전, 사내망 밖, 그 밖의 장애로 나눔', () => {
  assert.deepEqual(afterMeError(error('AUTH_REQUIRED')), { at: 'login' })
  assert.deepEqual(afterMeError(error('NETWORK_NOT_ALLOWED')), { at: 'outside' })
  assert.deepEqual(afterMeError(error('NETWORK')), { at: 'failed', error: '오류 문구' })
})

test('로그아웃 실패는 벤핏에서 나갔으면 로그인 화면, 아니면 보던 화면에 남음', () => {
  assert.deepEqual(afterLogoutError(error('ERP_UNAVAILABLE')), { at: 'login', error: '벤핏에서는 로그아웃했지만 회사 로그인은 끝내지 못했어요.' })
  assert.deepEqual(afterLogoutError(error('AUTH_REQUIRED')), { at: 'login' })
  assert.equal(afterLogoutError(error('FORBIDDEN')), undefined)
})
