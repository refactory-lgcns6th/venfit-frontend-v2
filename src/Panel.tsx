import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconClose } from './Icons'

// 글을 쓰거나 사이드바에서 움직이는 중. 빈 메시지 입력창은 대화가 열리며 저절로 초점을 받은 것이라 세지 않음
export function isBusy() {
  const at = document.activeElement
  if (at?.matches('.composer textarea')) return !!(at as HTMLTextAreaElement).value
  return !!at?.matches('input:not([type=checkbox], [type=radio]), textarea, select') || (!!at?.closest('.side') && !at.closest('[aria-current], .new-btn, .brand'))
}

// 대화 오른쪽에 붙는 상세 패널. 카드 안에서 그려도 화면 틀(.app)의 마지막 칸에 놓임
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null)
  const id = useId()
  useEffect(() => {
    if (!isBusy() && !box.current!.contains(document.activeElement)) box.current!.focus({ preventScroll: true }) // 알림에서 저절로 열릴 때 하던 일을 끊지 않음
  }, [])
  return createPortal(
    <aside className="panel" ref={box} tabIndex={-1} aria-labelledby={id} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <div className="panel-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="btn btn-ghost btn-ico" aria-label="패널 닫기" onClick={onClose}><IconClose /></button>
      </div>
      <div className="panel-body" tabIndex={0} role="group" aria-labelledby={id}>{children}</div>
    </aside>,
    document.querySelector('.app')!,
  )
}
