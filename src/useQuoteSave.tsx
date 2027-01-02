import { useEffect, useRef, useState } from 'react'
import { goneOf, type ApiError } from './api'
import { lockedOf } from './quote'
import { unsure } from './select'

type Result = { text: string; bad?: true; lost?: true } // lost: 서버가 처리했는지 모름
type On = { onChanged: () => void; onGone: (text: string) => void; onSignedOut: () => void }

// 견적을 바꾸는 중인 요청. 패널이나 화면을 새로 열면 끝난 뒤에 읽게 함
export const changing = new Map<string, Promise<void>>()
const unseen = new Map<string, Result>() // 저장하는 동안 패널을 닫아 아직 보지 못한 결과

const QUOTE = { it: '이 견적을', its: '견적의', refusedOf: lockedOf }

// 한 견적을 바꾸고 결과를 누른 자리에 보여 줌. key는 폼마다 다름. open은 지금도 바꿀 수 있는지. 다시 보내도 결과가 같은 요청에만 씀. target은 견적이 아닌 것을 바꿀 때의 이름과 거절된 까닭
export function useQuoteSave(key: string, open: boolean, { onChanged, onGone, onSignedOut }: On, target = QUOTE) {
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState(() => unseen.get(key))
  const box = useRef<HTMLElement>(null)
  useEffect(() => () => void unseen.delete(key), [])

  // what: '값을' 등 바꾸려던 것, again: 결과를 모를 때의 안내, done: 저장한 뒤의 안내를 줌
  const save = (send: () => Promise<unknown>, what: string, again: string, done: () => string) => {
    if (changing.has(key)) return
    box.current!.focus({ preventScroll: true }) // 저장하는 동안 누른 버튼을 쓸 수 없음
    setSaving(true)
    setResult(undefined)
    const end = (next: Result) => {
      unseen.set(key, next)
      setResult(next)
    }
    changing.set(key, send().finally(() => changing.delete(key)).then(() => end({ text: done() }), (e: ApiError) => {
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e, target.it)
      if (e.code === 'NOT_FOUND') return onGone(gone!.text)
      const text = gone ? `${what} 바꾸지 못했어요. ${e.message}` : unsure(e) ? again : target.refusedOf(e, what)
      end({ text, bad: true, ...(unsure(e) && { lost: true }) })
      if (gone) onGone(text)
    }).then(() => {
      setSaving(false)
      onChanged() // 저장하지 못했어도 그사이 견적이나 업무의 상태가 바뀌었을 수 있음
    }))
  }
  const status = (
    <div role="status">
      {saving && <p className="muted">저장하고 있어요.</p>}
      {result && <p className={result.bad && 'err'}>{result.lost && !open ? `응답을 받지 못했고 그사이 ${target.its} 상태가 바뀌었어요. 지금 내용을 확인해 주세요.` : result.text}</p>}
    </div>
  )
  return { box, saving, status, said: result?.text, hidden: !open && !result && !saving /* 저장하는 사이 바꿀 수 없게 됐으면 결과만 남김 */, save, say: (text?: string) => setResult(text ? { text } : undefined) }
}
