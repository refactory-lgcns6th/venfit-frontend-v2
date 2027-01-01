const today = () => new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' })

// 첫 화면. 할 일 목록은 인사 아래에 붙음
export function Home({ name }: { name: string }) {
  return (
    <main className="main">
      <header className="top">{today()}</header>
      <div className="thread">
        <div className="col home">
          <div className="hello">
            <span className="ai-mark" aria-hidden="true" />
            <h2><b>{name} 님,</b> 안녕하세요</h2>
          </div>
        </div>
      </div>
    </main>
  )
}
