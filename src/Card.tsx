import type { ReactNode, Ref } from 'react'

// 대화 속 카드의 틀. 안에는 card-body, tbl-wrap, card-note, card-foot를 차례로 넣음
export function Card({ title, meta, box, children }: { title: string; meta?: ReactNode; box?: Ref<HTMLElement>; children: ReactNode }) {
  return (
    <section className="card" ref={box} tabIndex={-1} aria-label={title}>
      <div className="card-head"><h2>{title}</h2>{meta && <span className="meta">{meta}</span>}</div>
      {children}
    </section>
  )
}
