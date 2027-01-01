import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { api, apiPage, apiPart, download, goneOf, loginUrl, sendMessage } from './api.ts'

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

test('고칠 때 보던 버전을 If-Match로 보냄', async () => {
  cookie('')
  const f = reply(200, '{"data":1}')
  await api('PATCH', '/x', { body: {}, ifMatch: 3 })
  assert.equal((f.mock.calls[0].arguments as unknown as [string, RequestInit])[1].headers!['If-Match' as never], '3')
})

test('오류의 자세한 내용을 함께 전함', async () => {
  reply(422, '{"error":{"code":"MISSING_REQUIRED","message":"","details":["a"]}}')
  await assert.rejects(api('GET', '/x'), { details: ['a'] })
})

test('명세 형식 오류는 코드와 문구를 그대로 전함', async () => {
  reply(401, '{"error":{"code":"AUTH_REQUIRED","message":"로그인이 필요합니다."}}')
  await assert.rejects(api('GET', '/me'), { code: 'AUTH_REQUIRED', message: '로그인이 필요합니다.' })
})

test('뜻이 같은 코드는 화면 문구로 바꾸고, 사유가 서버 문장에만 있는 코드는 그대로 둠', async () => {
  reply(503, '{"error":{"code":"ERP_UNAVAILABLE","message":"ERP 어댑터의 응답을 읽지 못했습니다."}}')
  await assert.rejects(api('GET', '/me'), { code: 'ERP_UNAVAILABLE', message: 'ERP나 회사 로그인 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.' })
  reply(422, '{"error":{"code":"VALIDATION_FAILED","message":"기한이 지났습니다."}}')
  await assert.rejects(api('GET', '/me'), { message: '기한이 지났습니다.' })
})

test('JSON이 아닌 오류와 연결 실패도 ApiError로 바꿈', async () => {
  reply(502, '<html>')
  await assert.rejects(api('GET', '/me'), { code: 'UNKNOWN' })
  mock.restoreAll()
  mock.method(globalThis, 'fetch', async () => { throw new TypeError('failed') })
  await assert.rejects(api('GET', '/me'), { code: 'NETWORK' })
})

test('목록은 다음 쪽 자리와 일부 실패를 함께 받고, 없으면 마지막 쪽으로 봄', async () => {
  reply(200, '{"data":[1],"meta":{"nextCursor":"c1","partial":true}}')
  assert.deepEqual(await apiPage('/chat/sessions'), { items: [1], nextCursor: 'c1', partial: true })
  mock.restoreAll()
  reply(200, '{"data":[]}')
  assert.deepEqual(await apiPage('/chat/sessions'), { items: [], nextCursor: null, partial: false })
})

test('일부 실패와 함께 불러오지 못한 곳을 받음', async () => {
  reply(200, '{"data":1,"meta":{"partial":true,"failedSources":["APPROVAL_PENDING"]}}')
  assert.deepEqual(await apiPart('/briefing'), { data: 1, partial: true, failed: ['APPROVAL_PENDING'] })
  mock.restoreAll()
  reply(200, '{"data":1}')
  assert.deepEqual(await apiPart('/briefing'), { data: 1, partial: false, failed: [] })
})

test('돌아올 주소를 인코딩함', () => {
  assert.equal(loginUrl('/chat/1?a=b&c=d'), '/api/v1/auth/login?returnTo=%2Fchat%2F1%3Fa%3Db%26c%3Dd')
})

test('메시지의 중복 방지 키는 clientMessageId와 같음', async () => {
  cookie('XSRF-TOKEN=t')
  const f = reply(200, 'event: turn.completed\ndata: {}\n\n')
  const events = []
  for await (const e of sendMessage('c/1', 'k1', '볼트', new AbortController().signal, () => events.push('받음'))) events.push(e.type)
  const [url, init] = f.mock.calls[0].arguments as unknown as [string, RequestInit]
  assert.equal(url, '/api/v1/chat/sessions/c%2F1/messages')
  assert.equal(init.headers!['Idempotency-Key' as never], 'k1')
  assert.deepEqual(JSON.parse(init.body as string), { clientMessageId: 'k1', text: '볼트' })
  assert.deepEqual(events, ['받음', 'turn.completed'])
})

test('파일을 받을 수 있을 때만 새 탭을 엶', async () => {
  const opened: string[] = []
  const page: { opener?: null } = {}
  let tab: object | null = page
  Object.assign(globalThis, { window: { open: (url: string) => { opened.push(url); return tab } } })
  const f = mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) => ({ ok: false, type: 'opaqueredirect', body: null }) as unknown as Response) // 저장소 주소로 넘어가는 응답
  await download('/f/0')
  assert.deepEqual(opened, ['/api/v1/f/0'])
  assert.equal(f.mock.calls[0].arguments[1]!.redirect, 'manual')
  assert.equal(page.opener, null)
  tab = null
  await assert.rejects(download('/f/0'), { code: 'BLOCKED' })
  mock.restoreAll()
  reply(423, '{"error":{"code":"SCAN_PENDING","message":"검사하고 있습니다."}}')
  await assert.rejects(download('/f/0'), { code: 'SCAN_PENDING' })
  assert.equal(opened.length, 2)
})

test('볼 수 없는 대상을 조회 실패와 구분하고, 망이 막힌 때만 다시 조회하게 함', () => {
  assert.match(goneOf({ code: 'NOT_FOUND' }, '이 메일을')!.text, /^이 메일을 볼 수 없어요/)
  assert.match(goneOf({ code: 'FORBIDDEN' }, '이 메일을')!.text, /^이 메일을 볼 권한이 없어요/)
  assert.match(goneOf({ code: 'NETWORK_NOT_ALLOWED' }, '이 메일을')!.text, /VPN/)
  assert.deepEqual(['NOT_FOUND', 'FORBIDDEN', 'NETWORK_NOT_ALLOWED'].map((code) => goneOf({ code }, '')!.again), [undefined, undefined, true])
  assert.equal(goneOf({ code: 'ERP_UNAVAILABLE' }, '이 메일을'), undefined)
})
