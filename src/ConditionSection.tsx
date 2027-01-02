import { useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { rerunBodyOf, SOURCE, unsentConditions, type Conditions, type Run } from './recommend'
import { keepUnsent, unsentOf } from './unsent'

type Props = { empNo: string; target: string; run: Run; busy: boolean; onStay: () => void /* 펼쳐도 누른 줄이 밀리지 않게 함 */; onSubmit?: (body: unknown) => void /* 지금 다시 추천받을 수 있을 때만 있음 */ }

const BLANK = { text: '', isRequired: false }

// U-040의 조건 목록과 U-044에 보낼 새 조건. 보낼 때까지 쓰던 것을 남겨 둠
export function ConditionSection({ empNo, target, run: { criteria }, busy, onStay, onSubmit }: Props) {
  const [draft, setDraft] = useState(() => unsentConditions(unsentOf(empNo, target), criteria))
  const [opened] = useState(() => !!rerunBodyOf(draft))
  const id = useId()
  const body = rerunBodyOf(draft)
  const rows = draft.rows.length ? draft.rows : [BLANK]
  const change = (next: Conditions) => {
    setDraft(next)
    keepUnsent(empNo, target, rerunBodyOf(next) ? JSON.stringify(next) : '')
  }
  const write = (i: number, row: Partial<typeof BLANK>) => change({ ...draft, rows: rows.map((r, n) => n === i ? { ...r, ...row } : r) })
  const listed = criteria.filter((c) => c.text)
  return (
    <details className="card-more" open={opened}>
      <summary onClick={onStay}>추천 조건 {listed.length}개{onSubmit && ' 보기·바꾸기'}</summary>
      <ul>
        {listed.map((c) => {
          const out = draft.removes.includes(c.criterionKey)
          return (
            <li key={c.criterionKey}>
              {out && onSubmit ? <s>{c.text}</s> : c.text}
              <small>{c.isRequired ? '필수' : '참고'} · {SOURCE[c.criterionSource] ?? '조건'}{out && onSubmit && ' · 다시 추천할 때 뺌'}</small>
              {onSubmit && c.criterionSource === 'BUYER_ADDED' && <button type="button" className="link" aria-label={`${c.text} ${out ? '되돌리기' : '빼기'}`} onClick={() => change({ ...draft, removes: out ? draft.removes.filter((key) => key !== c.criterionKey) : [...draft.removes, c.criterionKey] })}>{out ? '되돌리기' : '빼기'}</button>}
            </li>
          )
        })}
      </ul>
      {onSubmit && (
        <form aria-label="추천 조건 바꾸기" onSubmit={(e) => { e.preventDefault(); if (body && !busy) onSubmit(body) }}>
          {rows.map((row, i) => (
            <fieldset key={i}>
              <legend className="sr">추가할 조건 {i + 1}</legend>
              <div className="field">
                <label htmlFor={`${id}${i}`}>추가할 조건</label>
                <textarea id={`${id}${i}`} rows={2} maxLength={200} value={row.text} onChange={(e) => write(i, { text: e.target.value })} />
              </div>
              <label className="pick"><input className="chk" type="checkbox" checked={row.isRequired} onChange={(e) => write(i, { isRequired: e.target.checked })} />필수 조건</label>
            </fieldset>
          ))}
          <p className="muted">필수 조건에 맞지 않거나 확인되지 않은 업체는 추천에서 빠져요. 이미 고른 업체는 그대로예요.</p>
          <div className="row">
            <button type="submit" className="btn btn-sec" disabled={!body} aria-disabled={busy}>다시 추천받기</button>
            <button type="button" className="btn btn-sec" disabled={!rows.at(-1)!.text.trim()} onClick={(e) => {
              const form = e.currentTarget.form!
              flushSync(() => change({ ...draft, rows: [...rows, BLANK] }))
              form.querySelector<HTMLElement>('fieldset:last-of-type textarea')!.focus() // 누른 버튼은 새 칸을 쓸 때까지 잠김
            }}>조건 하나 더 쓰기</button>
          </div>
        </form>
      )}
    </details>
  )
}
