import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconClose } from './Icons'

// 대화 오른쪽에 붙는 상세 패널. 카드 안에서 그려도 화면 틀(.app)의 마지막 칸에 놓임
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null)
  const id = useId()
  useEffect(() => {
    if ((document.activeElement as HTMLTextAreaElement | null)?.value) return // 알림에서 저절로 열릴 때 쓰던 글을 끊지 않음
    box.current!.focus({ preventScroll: true })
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
