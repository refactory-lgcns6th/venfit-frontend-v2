import type { ApiError, Me } from './api.ts'

// 로그인 상태마다 보일 화면. 조회와 로그아웃의 결과를 이 상태로 바꿈
export type Session =
  | { at: 'loading' }
  | { at: 'login'; error?: string; ended?: boolean } // ended는 쓰던 중에 로그인이 끝남
  | { at: 'outside' } // 사내망 밖
  | { at: 'failed'; error: string }
  | { at: 'no-role' }
  | { at: 'in'; me: Me }

type Failure = Pick<ApiError, 'code' | 'message'>

export const afterMe = (me: Me): Session => (me.roles.length ? { at: 'in', me } : { at: 'no-role' })

export const afterMeError = ({ code, message }: Failure): Session =>
  code === 'AUTH_REQUIRED' ? { at: 'login' } : code === 'NETWORK_NOT_ALLOWED' ? { at: 'outside' } : { at: 'failed', error: message }

// undefined면 로그아웃되지 않아 보던 화면에 오류만 보임
export const afterLogoutError = ({ code }: Pick<ApiError, 'code'>): Session | undefined =>
  // 503은 벤핏 로그아웃은 끝났고 회사 로그인만 남은 상태
  code === 'ERP_UNAVAILABLE' ? { at: 'login', error: '벤핏에서는 로그아웃했지만 회사 로그인은 끝내지 못했어요.' } : code === 'AUTH_REQUIRED' ? { at: 'login' } : undefined
