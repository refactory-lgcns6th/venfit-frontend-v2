import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, type Me } from './api'
import { Home } from './Home'
import { Login, Notice } from './Login'
import { Shell } from './Shell'

type State = { at: 'loading' } | { at: 'login'; error?: string } | { at: 'failed'; error: ApiError } | { at: 'in'; me: Me }

export function App() {
  const [state, setState] = useState<State>({ at: 'loading' })
  const [logoutError, setLogoutError] = useState('')

  const load = useCallback(() => {
    setState({ at: 'loading' })
    api<Me>('GET', '/me').then(
      (me) => setState({ at: 'in', me }),
      (error: ApiError) => setState(error.code === 'AUTH_REQUIRED' ? { at: 'login' } : { at: 'failed', error }),
    )
  }, [])
  useEffect(load, [load])

  const logout = () => {
    setLogoutError('')
    api('POST', '/auth/logout').then(
      () => setState({ at: 'login' }),
      (error: ApiError) => {
        // 503은 벤핏 로그아웃은 끝났고 회사 로그인만 남은 상태
        if (error.code === 'ERP_UNAVAILABLE') setState({ at: 'login', error: error.message })
        else if (error.code === 'AUTH_REQUIRED') setState({ at: 'login' })
        else setLogoutError(error.message)
      },
    )
  }

  if (state.at === 'loading') return <main className="login" aria-busy="true" />
  if (state.at === 'login') return <Login error={state.error} />
  if (state.at === 'failed') {
    return state.error.code === 'NETWORK_NOT_ALLOWED'
      ? <Notice title="사내망에서만 쓸 수 있어요" body="사내망이나 VPN에 연결한 뒤 다시 시도해 주세요." action="다시 시도" onAction={load} />
      : <Notice title="벤핏을 열지 못했어요" body={state.error.message} action="다시 시도" onAction={load} />
  }
  if (!state.me.roles.length) {
    return <Notice title="아직 쓸 수 있는 역할이 없어요" body="벤핏 관리자에게 역할을 요청해 주세요." action="로그아웃" onAction={logout} error={logoutError} />
  }
  return <Shell me={state.me} onLogout={logout} error={logoutError}><Home name={state.me.displayName} /></Shell>
}
