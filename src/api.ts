// API 명세 v0.6 공통 규칙: 성공은 { data }, 실패는 { error: { code, message, traceId } }

export type Role = 'REQUESTER' | 'BUYER' | 'ADMIN' | 'OPERATOR'
export type Me = { empNo: string; displayName: string; roles: Role[]; erpScopes: string[] }

export class ApiError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const csrf = () => document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/)?.[1]

export async function api<T>(method: 'GET' | 'POST', path: string): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = method === 'GET' ? undefined : csrf()
  if (token) headers['X-XSRF-TOKEN'] = decodeURIComponent(token)

  const res = await fetch(`/api/v1${path}`, { method, headers }).catch(() => {
    throw new ApiError('NETWORK', '서버에 연결하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.')
  })
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (res.ok && body) return body.data
  // 게이트웨이 오류처럼 명세 형식이 아닌 응답도 있음
  throw new ApiError(body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? '서버에 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.')
}

export const loginUrl = (returnTo: string) => `/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`
