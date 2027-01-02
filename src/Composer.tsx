import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { IconSend } from './Icons'

type Props = {
  initial: string // 지난번에 쓰다 만 글
  suggestions: string[] // 입력창 위의 칩. 입력과 앞부분이 같으면 나머지를 회색으로도 보여 줌
  working: boolean
  blocked: boolean // 대화를 불러오는 중. 쓰던 글은 남기고 보내기만 막음
  onType: (text: string) => void
  onSend: (text: string) => void
  onStop: () => void
}

// Tab 추천 받기, Esc 추천 숨기기, Enter 보내기, Shift+Enter 줄바꿈
export function Composer({ initial, suggestions, working, blocked, onType, onSend, onStop }: Props) {
  const [text, setText] = useState(initial)
  const [dismissed, setDismissed] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const hit = dismissed ? undefined : suggestions.find((s) => s.startsWith(text) && s !== text)

  // 줄이 늘면 입력창도 같이 늘어남(최대 6줄쯤)
  useLayoutEffect(() => {
    const el = field.current!
    el.style.height = '0'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text])

  // 대화를 늦게 불러와도, 그사이 사이드바에서 하던 입력과 이동은 뺏지 않음
  useEffect(() => {
    const el = field.current!
    el.setSelectionRange(text.length, text.length) // 되살린 글 끝에서 이어 씀
    el.scrollTop = el.scrollHeight
    const at = document.activeElement
    if (!at?.closest('.side') || at.closest('[aria-current], .new-btn:not(.alert-btn), .brand')) el.focus()
  }, [])

  const change = (value: string) => { setText(value); setDismissed(false); onType(value) }
  const send = () => {
    if (working || blocked || !text.trim()) return
    onSend(text.trim())
    change('')
    field.current!.focus() // 보내기 버튼이 사라지며 초점을 잃지 않게 함
  }

  return (
    <>
      {!!suggestions.length && (
        <div className="chips" role="group" aria-label="추천 문장">
          {suggestions.map((s) => <button key={s} type="button" className="chip" onClick={() => { change(s); field.current!.focus() }}>{s}</button>)}
        </div>
      )}
      <form className={`composer${working ? ' is-working' : ''}`} onSubmit={(e) => { e.preventDefault(); send() }}>
        <div className="composer-field">
          <label htmlFor={id} className="sr">벤핏에게 쓰기</label>
          <textarea
            ref={field}
            id={id}
            rows={1}
            value={text}
            placeholder={hit ? '' : working ? '벤핏이 일하는 동안에도 다음 요청을 쓸 수 있어요' : '무엇을 도와드릴까요?'}
            aria-describedby={`${id}-hint`}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return // 한글 조합을 끝내는 Enter는 보내기가 아님. Safari는 229로만 알 수 있음
              if (e.key === 'Tab' && !e.shiftKey && hit) { e.preventDefault(); change(hit) }
              else if (e.key === 'Escape') setDismissed(true)
              else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!e.repeat) send() } // 멈추기에서 길게 누른 Enter가 이어져 보내지 않게 함
            }}
          />
          {hit && <div className="ghost" aria-hidden="true"><span className="typed">{text}</span>{hit.slice(text.length)}<kbd>Tab</kbd></div>}
          <span id={`${id}-hint`} className="sr">{hit ? `추천 문장: ${hit}. Tab 키로 입력, Esc 키로 숨김` : ''}</span>
        </div>
        {/* 더블클릭의 두 번째 누름이 입력창의 초점을 뺏지 않게 함 */}
        <div className="composer-bar" onMouseDown={(e) => e.preventDefault()}>
          <span className="hint">Enter 보내기 · Shift+Enter 줄바꿈</span>
          {/* key가 없으면 같은 버튼을 재사용해, 멈추기를 누르는 도중 보내기로 바뀌어 전송됨 */}
          {working
            ? <button key="stop" type="button" className="stop" onClick={(e) => { if (e.detail < 2) { onStop(); field.current!.focus() } }}><i />멈추기</button>
            : (
              <button key="send" type="submit" className="send" aria-label="보내기" disabled={blocked || !text.trim()} onClick={(e) => { if (e.detail > 1) e.preventDefault() }}>
                <IconSend />
              </button>
            )}
        </div>
      </form>
    </>
  )
}
