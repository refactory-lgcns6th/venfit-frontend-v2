import { useCallback, useEffect, useState } from 'react'
import { api, type ApiError, type Me } from './api'
import { Home } from './Home'
import { Login, Notice } from './Login'
import { afterLogoutError, afterMe, afterMeError, type Session } from './session'
import { Shell } from './Shell'

export function App() {
  const [session, setSession] = useState<Session>({ at: 'loading' })
  const [logoutError, setLogoutError] = useState('')

  const load = useCallback(() => {
    setSession({ at: 'loading' })
    api<Me>('GET', '/me').then((me) => setSession(afterMe(me)), (error: ApiError) => setSession(afterMeError(error)))
  }, [])
  useEffect(load, [load])

  const logout = () => {
    setLogoutError('')
    api('POST', '/auth/logout').then(
      () => setSession({ at: 'login' }),
      (error: ApiError) => {
        const next = afterLogoutError(error)
        if (next) setSession(next)
        else setLogoutError(error.message)
      },
    )
  }

  switch (session.at) {
    case 'loading': return <main className="login" aria-busy="true" />
    case 'login': return <Login error={session.error} />
    case 'outside': return <Notice title="사내망에서만 쓸 수 있어요" body="사내망이나 VPN에 연결한 뒤 다시 시도해 주세요." action="다시 시도" onAction={load} />
    case 'failed': return <Notice title="벤핏을 열지 못했어요" body={session.error} action="다시 시도" onAction={load} />
    case 'no-role': return <Notice title="아직 쓸 수 있는 역할이 없어요" body="벤핏 관리자에게 역할을 요청해 주세요." action="로그아웃" onAction={logout} error={logoutError} />
    case 'in': return <Shell me={session.me} onLogout={logout} error={logoutError}><Home name={session.me.displayName} /></Shell>
  }
}
