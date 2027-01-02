import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type ApiError, type Channel, type Me } from './api'
import { Chat } from './Chat'
import { ChatList } from './ChatList'
import type { Answered } from './consent'
import type { ConversationSummary } from './conversations'
import { Home, today } from './Home'
import { Login, Notice } from './Login'
import { afterLogoutError, afterMe, afterMeError, type Session } from './session'
import { MirrorStatus } from './MirrorStatus'
import { NotificationPanel } from './NotificationPanel'
import type { Aim, AlertDetail } from './notifications'
import { Shell } from './Shell'
import type { Outcome } from './submit'
import { clearUnsent, moveUnsent, restoreSending } from './unsent'

// 주소: / 새 대화 · /chat/{conversationId} 지난 대화
const openChat = () => {
  const id = location.pathname.match(/^\/chat\/([^/]+)$/)?.[1]
  try { return id && decodeURIComponent(id) } catch { return id }
}

export function App() {
  const [session, setSession] = useState<Session>({ at: 'loading' })
  const [chat, setChat] = useState<{ id?: string; opened: number; detail?: AlertDetail & { nth: number }; aim?: Aim }>({ id: openChat(), opened: 0 }) // opened가 바뀌면 화면을 새로 그림. detail은 알림에서 연 상세
  const [createdId, setCreatedId] = useState<string>()
  const [turns, setTurns] = useState(0)
  const [infos, setInfos] = useState<Record<string, ConversationSummary | string>>({}) // 대화마다 둬서 늦게 온 앞 대화의 정보가 지금 것을 덮지 않게 함. 글이면 알지 못하는 까닭
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({}) // 구매요청마다 둠. 결과를 모르거나 기다리는 중에 다른 대화에 다녀와도 확인할 수 있게 함
  const [answers, setAnswers] = useState<Record<string, Answered>>({}) // 동의 질문에 답한 결과. 물은 턴마다 두고, 같은 이유로 여기 둠. 끝난 답은 늦게 온 앞 응답으로 바꾸지 않음
  const [alerted, setAlerted] = useState(0) // 알림을 눌러 대화를 연 횟수
  const [logoutError, setLogoutError] = useState('')
  const leaving = useRef(false)

  const load = useCallback(() => {
    setSession({ at: 'loading' })
    api<Me>('GET', '/me').then((me) => setSession(afterMe(me)), (error: ApiError) => setSession(afterMeError(error)))
  }, [])
  useEffect(load, [load])
  useEffect(() => {
    const onMove = () => setChat((c) => ({ id: openChat(), opened: c.opened + 1 }))
    addEventListener('popstate', onMove)
    return () => removeEventListener('popstate', onMove)
  }, [])
  const open = (id?: string) => {
    const path = id ? `/chat/${encodeURIComponent(id)}` : '/'
    if (id && path === location.pathname) return // 보던 대화를 다시 누르면 쓰던 글과 받던 답변을 그대로 둠
    if (path !== location.pathname) history.pushState(null, '', path)
    setChat((c) => ({ id, opened: c.opened + 1 }))
  }
  const onCreated = (empNo: string, id: string) => {
    moveUnsent(empNo, id)
    history.pushState(null, '', `/chat/${encodeURIComponent(id)}`)
    setChat((c) => ({ ...c, id }))
    setCreatedId(id)
  }

  const logout = () => {
    setLogoutError('')
    leaving.current = true
    const done = (next: Session) => {
      clearUnsent() // 쓰던 글을 다음 사람이 볼 수 없게 함
      setSession(next)
    }
    api('POST', '/auth/logout').then(
      () => done({ at: 'login' }),
      (error: ApiError) => {
        const next = afterLogoutError(error)
        if (next) return done(next)
        leaving.current = false
        setLogoutError(error.message)
      },
    )
  }
  const signedOut = () => {
    restoreSending()
    setSession((s) => s.at === 'in' ? { at: 'login', ended: !leaving.current } : s) // 로그아웃한 뒤 늦게 온 응답은 무시함
  }

  switch (session.at) {
    case 'loading': return <main className="login" aria-busy="true" />
    case 'login': return <Login error={session.error} ended={session.ended} />
    case 'outside': return <Notice title="사내망에서만 쓸 수 있어요" body="사내망이나 VPN에 연결한 뒤 다시 시도해 주세요." action="다시 시도" onAction={load} />
    case 'failed': return <Notice title="벤핏을 열지 못했어요" body={session.error} action="다시 시도" onAction={load} />
    case 'no-role': return <Notice title="아직 쓸 수 있는 역할이 없어요" body="벤핏 관리자에게 역할을 요청해 주세요." action="로그아웃" onAction={logout} error={logoutError} />
    case 'in': {
      const { me } = session
      // shortcut: 두 역할을 다 가진 사람은 구매 담당으로 시작함. 역할을 고르는 화면이 정해지면 바꿈
      const channel: Channel | undefined = me.roles.includes('BUYER') ? 'BUYER' : me.roles.includes('REQUESTER') ? 'REQUESTER' : undefined
      return (
        <Shell
          me={me}
          onNewChat={channel && (() => open())}
          alerts={channel === 'BUYER' && <NotificationPanel onChoose={() => setChat((c) => ({ ...c, aim: undefined }))} onOpen={(id, aim) => { setAlerted((n) => n + 1); open(id); setChat((c) => ({ ...c, aim })) }} onDetail={(detail) => setChat((c) => ({ ...c, detail: { ...detail, nth: (c.detail?.nth ?? 0) + 1 } }))} onSignedOut={signedOut} />}
          list={channel && <ChatList currentId={chat.id} createdId={createdId} turns={turns} onInfo={(id, info) => setInfos((all) => typeof info === 'string' && typeof all[id] === 'object' ? all : { ...all, [id]: info })} onOpen={open} onSignedOut={signedOut} />}
          foot={<MirrorStatus changes={`${chat.opened} ${turns}`} onSignedOut={signedOut} />}
          onLogout={logout}
          error={logoutError}
        >
          {channel
            ? <Chat key={chat.opened} me={me} channel={channel} conversationId={chat.id} summary={chat.id ? infos[chat.id] : undefined} alerted={alerted} detail={chat.detail} aim={chat.aim} outcomes={outcomes} onOutcome={(id, now) => setOutcomes((all) => ({ ...all, [id]: { ...all[id], ...now } }))} answers={answers} onAnswered={(turnId, now) => setAnswers((all) => all[turnId]?.done ? all : { ...all, [turnId]: now })} onCreated={(id) => onCreated(me.empNo, id)} onTurnEnd={() => setTurns((n) => n + 1)} onSignedOut={signedOut} />
            : <main className="main"><header className="top">{today()}</header><div className="thread"><div className="col home"><Home name={me.displayName} text="안녕하세요" note="채팅은 요청자와 구매 담당만 쓸 수 있어요." /></div></div></main>}
        </Shell>
      )
    }
  }
}
