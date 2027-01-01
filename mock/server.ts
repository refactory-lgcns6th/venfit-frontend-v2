// 백엔드가 준비되기 전에 화면을 확인하는 가짜 응답. 모양은 API 명세 v0.6을 따름. 이미지에는 들어가지 않음
// 실행: npm run mock. 로그인할 사람은 MOCK_USER로 고름(requester, buyer, norole). 오류는 MOCK_ME_ERROR=NETWORK_NOT_ALLOWED처럼 고름
import { createServer } from 'node:http'

const users = {
  requester: { empNo: 'E1001', displayName: '신상혁', roles: ['REQUESTER'], erpScopes: ['erp.write'] },
  buyer: { empNo: 'E2001', displayName: '한지산', roles: ['BUYER'], erpScopes: ['erp.write'] },
  norole: { empNo: 'E9001', displayName: '김새봄', roles: [], erpScopes: [] },
}
const me = users[(process.env.MOCK_USER ?? 'buyer') as keyof typeof users]
const status: Record<string, number> = { AUTH_REQUIRED: 401, FORBIDDEN: 403, NETWORK_NOT_ALLOWED: 403, NOT_FOUND: 404, VALIDATION_FAILED: 422, ERP_UNAVAILABLE: 503 }

createServer((req, res) => {
  const url = new URL(req.url!, 'http://localhost')
  const cookies = req.headers.cookie ?? ''
  const loggedIn = cookies.includes('VENFIT_SESSION=mock')
  const json = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
  const fail = (code: string, message: string) => json(status[code], { error: { code, message, details: [], traceId: 'mock' } })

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
