import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import type { Me, Role } from './api'
import { IconPlus } from './Icons'
import logo from './assets/logo.svg'
import { flowMode, MODES, savedMode } from './mode'

const ROLE: Record<Role, string> = { REQUESTER: '요청자', BUYER: '구매 담당', ADMIN: '관리자', OPERATOR: '운영자' }

function ModeSwitch() {
  const [mode, setMode] = useState(savedMode)
  return (
    <div className="mode" role="group" aria-label="화면 모드" style={{ '--i': MODES.findIndex((m) => m.value === mode) } as CSSProperties}>
      <span className="mode-thumb" aria-hidden="true" />
      {MODES.map((m) => (
        <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={(e) => { if (m.value !== mode) { flowMode(m.value, e.currentTarget); setMode(m.value) } }}>{m.label}</button>
      ))}
    </div>
  )
}

export function Shell({ me, onNewChat, alerts, list, foot, onLogout, error, children }: { me: Me; onNewChat?: () => void; alerts?: ReactNode; list?: ReactNode; foot?: ReactNode; onLogout: () => void; error?: string; children: ReactNode }) {
  const goHome = (e: MouseEvent) => { // 페이지를 새로 열면 결과를 모르는 요청의 안내와 키가 사라짐
    if (!onNewChat || e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault()
    onNewChat()
  }
  // 누르면 버튼 자리가 바뀌므로, 더블클릭의 두 번째가 그 자리로 온 다른 버튼을 누르지 않게 함
  return (
    <div className="app" onClickCapture={(e) => { if (e.detail > 1) { e.preventDefault(); e.stopPropagation() } }}>
      <nav className="side" aria-label="벤핏">
        <a className="brand" href="/" onClick={goHome} aria-label="벤핏 첫 화면으로"><img className="brand-icon" src={logo} alt="" />Ven:Fit</a>
        {onNewChat && <button type="button" className="new-btn" onClick={onNewChat}><IconPlus /> 새 구매요청</button>}
        {alerts}
        {list ?? <div className="side-scroll" />}
        {error && <p role="alert" className="side-err">{error}</p>}
        {foot}
        <ModeSwitch />
        <div className="me">
          <span className="avatar" aria-hidden="true">{me.displayName.slice(-2)}</span>
          <div><b>{me.displayName}</b><span>{me.roles.map((r) => ROLE[r]).join(' · ')}</span></div>
          <button type="button" className="logout" onClick={onLogout}>로그아웃</button>
        </div>
      </nav>
      {children}
    </div>
  )
}
