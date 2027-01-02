import type { ReactNode, Ref } from 'react'

// 대화 속 카드의 틀. 안에는 card-body, tbl-wrap, card-note, card-foot를 차례로 넣음
export function Card({ title, meta, end, linked, decide, box, children }: { title: string; linked?: boolean; /* 이 카드의 상세 패널이 열려 있음 */ decide?: boolean; /* 담당자의 승인을 기다림 */ meta?: ReactNode; end?: ReactNode; /* 제목 줄 오른쪽 끝 */ box?: Ref<HTMLElement>; children: ReactNode }) {
  return (
    <section className={`card${linked ? ' linked' : ''}${decide ? ' decide' : ''}`} ref={box} tabIndex={-1} aria-label={title}>
      <div className="card-head"><h2>{title}</h2>{meta && <span className="meta">{meta}</span>}{end && <div className="end">{end}</div>}</div>
      {children}
    </section>
  )
}
