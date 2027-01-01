// 백엔드가 준비되기 전에 화면을 확인하는 가짜 응답. 모양은 API 명세 v0.6을 따름. 이미지에는 들어가지 않음
// 실행: npm run mock. 로그인할 사람은 MOCK_USER로 고름(requester, buyer, norole). 오류는 MOCK_ME_ERROR=NETWORK_NOT_ALLOWED처럼 고름
// 대화에서 '끊김', '한도', '장애', '긴 답'이 든 문장을 보내면 그 상황을 흉내 냄. /chat/readonly와 /chat/expired도 있음
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'

const users = {
  requester: { empNo: 'E1001', displayName: '신상혁', roles: ['REQUESTER'], erpScopes: ['erp.write'] },
  buyer: { empNo: 'E2001', displayName: '한지산', roles: ['BUYER'], erpScopes: ['erp.write'] },
  norole: { empNo: 'E9001', displayName: '김새봄', roles: [], erpScopes: [] },
}
const me = users[(process.env.MOCK_USER ?? 'buyer') as keyof typeof users]
const status: Record<string, number> = { AUTH_REQUIRED: 401, FORBIDDEN: 403, NETWORK_NOT_ALLOWED: 403, NOT_FOUND: 404, VALIDATION_FAILED: 422, ERP_UNAVAILABLE: 503, SESSION_READ_ONLY: 409, RETENTION_EXPIRED: 410, USAGE_LIMIT_REACHED: 429 }

type Message = { chatMessageId: string; turnId: string; role: 'USER' | 'ASSISTANT'; content: string; refs: null; createdAt: string }
const chats = new Map<string, Message[]>()
type Summary = { conversationId: string; lastActiveAt: string; isReadOnly: boolean; linkStatus: string; prNos: string[]; items: { itemCode: string; itemName: string }[]; hasActiveWork: boolean }
const summaries = new Map<string, Summary>()
// 지난 대화. MOCK_LIST=empty면 없음, partial이면 일부 실패, fail이면 조회 실패
for (const [i, itemName] of (process.env.MOCK_LIST === 'empty' ? [] : ['글라스 리프트 핀', '진공 오링', '세라믹 히터', '육각볼트 M8', '리니어 가이드', '볼 스크류', '에어 실린더', '압력 센서', '쿼츠 튜브', '필터 카트리지', '서보 모터', '커플링', '베어링 6204', '석영 윈도우']).entries()) {
  const conversationId = randomUUID()
  const lastActiveAt = new Date(Date.now() - (i + 1) * 7 * 3600_000).toISOString()
  const registered = i % 5 !== 1
  summaries.set(conversationId, { conversationId, lastActiveAt, isReadOnly: i % 7 === 6, linkStatus: registered ? 'LINKED' : 'BEFORE_REGISTRATION', prNos: registered ? [`PR-2026-${1000 + i}`] : [], items: [{ itemCode: `VDF-${100 + i}`, itemName }], hasActiveWork: i % 3 !== 2 && i % 7 !== 6 })
  chats.set(conversationId, [{ chatMessageId: randomUUID(), turnId: conversationId, role: 'USER', content: `${itemName} 견적을 알려 주세요`, refs: null, createdAt: lastActiveAt }, { chatMessageId: randomUUID(), turnId: conversationId, role: 'ASSISTANT', content: '가짜 응답이에요.', refs: null, createdAt: lastActiveAt }])
}
const answered = new Map<string, string>() // clientMessageId → turnId
let failedOnce = false

createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://localhost')
  const cookies = req.headers.cookie ?? ''
  const loggedIn = cookies.includes('VENFIT_SESSION=mock')
  const json = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
  const fail = (code: string, message: string) => json(status[code], { error: { code, message, details: [], traceId: 'mock' } })

  const chat = url.pathname.match(/^\/api\/v1\/chat\/sessions(?:\/([^/]+)(\/messages)?)?$/)
  if (chat) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    const [, id, messages] = chat
    if (req.method === 'POST' && req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (req.method === 'POST' && !id) {
      const conversationId = randomUUID()
      chats.set(conversationId, [])
      summaries.set(conversationId, { conversationId, lastActiveAt: new Date().toISOString(), isReadOnly: false, linkStatus: (me.roles as string[]).includes('BUYER') ? 'UNVERIFIED' : 'BEFORE_REGISTRATION', prNos: [], items: [], hasActiveWork: false })
      const { channel } = await readJson(req) as { channel: string }
      return json(200, { data: { conversationId, channel, expiresAt: new Date(Date.now() + 90 * 86400_000).toISOString() } })
    }
    if (!id) {
      if (process.env.MOCK_LIST === 'fail') return fail('ERP_UNAVAILABLE', '가짜 오류입니다.')
      const [code, name, pr] = ['itemCode', 'itemName', 'prNo'].map((k) => url.searchParams.get(k))
      const found = [...summaries.values()].filter((s) => (!name || s.items.some((i) => i.itemName.includes(name))) && (!code || s.items.some((i) => i.itemCode === code)) && (!pr || s.prNos.includes(pr))).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      const from = Number(url.searchParams.get('cursor') ?? 0)
      return json(200, { data: found.slice(from, from + 10), meta: { nextCursor: from + 10 < found.length ? String(from + 10) : null, partial: process.env.MOCK_LIST === 'partial' } })
    }
    if (id === 'expired') return fail('RETENTION_EXPIRED', '보존 기간이 끝난 대화입니다.')
    const log = id === 'readonly' ? [{ chatMessageId: 'm1', turnId: 't1', role: 'USER' as const, content: '육각볼트 M8 200개가 필요해요', refs: null, createdAt: '2026-12-01T01:00:00Z' }] : chats.get(id)
    if (!log) return fail('NOT_FOUND', '대화를 찾을 수 없습니다.')
    if (req.method === 'GET' && !messages) {
      const isReadOnly = id === 'readonly' || !!summaries.get(id)?.isReadOnly
      return json(200, { data: { conversationId: id, isReadOnly, readOnlyReason: isReadOnly ? '끝난 업무의 대화라 읽기만 할 수 있습니다.' : null, linkStatus: 'BEFORE_REGISTRATION', messages: log, currentStatus: [], resumable: false } })
    }
    if (req.method === 'POST' && messages) {
      const { clientMessageId, text } = await readJson(req) as { clientMessageId: string; text: string }
      if (!clientMessageId || req.headers['idempotency-key'] !== clientMessageId) return fail('VALIDATION_FAILED', 'Idempotency-Key가 clientMessageId와 다릅니다.')
      if (text.includes('한도')) return fail('USAGE_LIMIT_REACHED', '이 구매요청에서 쓸 수 있는 사용량을 모두 썼습니다.')
      if (text.includes('장애') && (failedOnce = !failedOnce)) { res.writeHead(502); return res.end('<html>') }
      const turnId = answered.get(clientMessageId) ?? randomUUID()
      const say = (role: Message['role'], content: string) => log.push({ chatMessageId: randomUUID(), turnId, role, content, refs: null, createdAt: new Date().toISOString() })
      if (!answered.has(clientMessageId)) say('USER', text)
      answered.set(clientMessageId, turnId)
      const answer = `"${text}"라고 하셨네요. 지금은 가짜 응답이라 실제로 조회하거나 등록하지 않아요.` + (text.includes('긴 답') ? '\n\n화면이 따라 내려가는지 보는 줄이에요.'.repeat(30) : '')
      const event = (type: string, data: unknown) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      event('turn.started', { turnId })
      event('intent', { intentKind: 'GENERAL_QUESTION', toolInvocationAllowed: false })
      await wait(700)
      const parts = answer.match(/[\s\S]{1,6}/g)!
      for (const [i, part] of parts.entries()) {
        if (text.includes('끊김') && i === 4) { say('ASSISTANT', answer); return res.end() }
        event('message.delta', { text: part })
        await wait(40)
      }
      say('ASSISTANT', answer)
      const summary = summaries.get(id)
      if (summary) summary.lastActiveAt = new Date().toISOString()
      event('turn.completed', {})
      return res.end()
    }
  }

  switch (`${req.method} ${url.pathname}`) {
    case 'GET /api/v1/auth/login': {
      const returnTo = url.searchParams.get('returnTo') ?? '/'
      if (!/^\/(?!\/)/.test(returnTo)) return fail('VALIDATION_FAILED', '돌아갈 화면의 주소가 올바르지 않습니다.')
      res.writeHead(302, { Location: returnTo, 'Set-Cookie': ['VENFIT_SESSION=mock; Path=/; HttpOnly; SameSite=Lax', 'XSRF-TOKEN=mock-csrf; Path=/; SameSite=Lax'] })
      return res.end()
    }
    case 'GET /api/v1/me':
      if (process.env.MOCK_ME_ERROR) return fail(process.env.MOCK_ME_ERROR, '가짜 오류입니다.')
      return loggedIn ? json(200, { data: me }) : fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    case 'POST /api/v1/auth/logout':
      if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
      if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.')
      res.writeHead(204, { 'Set-Cookie': ['VENFIT_SESSION=; Path=/; Max-Age=0', 'XSRF-TOKEN=; Path=/; Max-Age=0'] })
      return res.end()
    default:
      return fail('NOT_FOUND', '찾을 수 없습니다.')
  }
}).listen(Number(process.env.PORT ?? 8080), 'localhost')
