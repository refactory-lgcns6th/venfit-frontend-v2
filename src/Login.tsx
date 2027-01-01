import type { ReactNode } from 'react'
import { loginUrl } from './api'
import logo from './assets/logo.svg'

function Card({ title, body, error, children }: { title: string; body: string; error?: string; children: ReactNode }) {
  return (
    <main className="login">
      <section className="login-card">
        <div className="login-brand"><img src={logo} width={24} height={24} alt="" />Ven:Fit</div>
        <div>
          <h1>{title}</h1>
          <p>{body}</p>
        </div>
        {children}
        {error && <p role="alert" className="err">{error}</p>}
      </section>
    </main>
  )
}

export function Login({ error, ended }: { error?: string; ended?: boolean }) {
  return (
    <Card title="채팅으로 끝내는 구매 업무" body="구매요청 등록부터 업체 추천, 견적 비교까지 벤핏이 대화 속에서 도와드려요." error={error}>
      {ended && <p role="alert">로그인이 끝나 다시 로그인해 주세요.</p>}
      <a className="btn btn-pri btn-wide" href={loginUrl(location.pathname + location.search)}>회사 계정으로 {ended && '다시 '}로그인</a>
    </Card>
  )
}

export function Notice({ title, body, error, action, onAction }: { title: string; body: string; error?: string; action: string; onAction: () => void }) {
  return (
    <Card title={title} body={body} error={error}>
      <button type="button" className="btn btn-sec btn-wide" onClick={onAction}>{action}</button>
    </Card>
  )
}
