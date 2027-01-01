import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { api, loginUrl } from './api.ts'

const reply = (status: number, body: string | null) => mock.method(globalThis, 'fetch', async () => new Response(body, { status }))
const cookie = (value: string) => Object.assign(globalThis, { document: { cookie: value } })
afterEach(() => mock.restoreAll())

test('성공하면 data만 돌려줌', async () => {
  reply(200, '{"data":{"empNo":"E1"}}')
  assert.deepEqual(await api('GET', '/me'), { empNo: 'E1' })
})

test('쓰기 요청에만 CSRF 헤더를 붙임', async () => {
  cookie('a=1; XSRF-TOKEN=t%3D1')
  const f = reply(204, null)
  await api('POST', '/auth/logout')
  assert.equal((f.mock.calls[0].arguments as unknown as [string, RequestInit])[1].headers!['X-XSRF-TOKEN' as never], 't=1')
  mock.restoreAll()
  const g = reply(200, '{"data":1}')
  await api('GET', '/me')
  assert.equal('X-XSRF-TOKEN' in (g.mock.calls[0].arguments as unknown as [string, RequestInit])[1].headers!, false)
})

test('명세 형식 오류는 코드와 문구를 그대로 전함', async () => {
  reply(401, '{"error":{"code":"AUTH_REQUIRED","message":"로그인이 필요합니다."}}')
  await assert.rejects(api('GET', '/me'), { code: 'AUTH_REQUIRED', message: '로그인이 필요합니다.' })
})

test('JSON이 아닌 오류와 연결 실패도 ApiError로 바꿈', async () => {
  reply(502, '<html>')
  await assert.rejects(api('GET', '/me'), { code: 'UNKNOWN' })
  mock.restoreAll()
  mock.method(globalThis, 'fetch', async () => { throw new TypeError('failed') })
  await assert.rejects(api('GET', '/me'), { code: 'NETWORK' })
})

test('돌아올 주소를 인코딩함', () => {
  assert.equal(loginUrl('/chat/1?a=b&c=d'), '/api/v1/auth/login?returnTo=%2Fchat%2F1%3Fa%3Db%26c%3Dd')
})
