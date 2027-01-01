export const today = () => new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long' })

// 첫 화면의 인사. 할 일 목록은 이 아래에 붙음
export function Home({ name, text, note }: { name: string; text: string; note?: string }) {
  return (
    <div className="hello enter">
      <span className="ai-mark" aria-hidden="true" />
      <h2><b>{name} 님,</b> {text}</h2>
      {note && <p>{note}</p>}
    </div>
  )
}
