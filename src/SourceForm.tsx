import { useEffect, useId, useState } from 'react'
import { api } from './api'
import { isRead, pickableOf, titleOf, type Quote } from './quote'
import { keepUnsent, unsentOf } from './unsent'
import { useQuoteSave } from './useQuoteSave'

type Props = { empNo: string; quote: Quote; closed: boolean; onChanged: () => void; onGone: (text: string) => void; onSignedOut: () => void }

// 회신에 붙은 PDF 중에서 견적서를 고름(U-146). 같은 요청을 다시 보내도 결과가 같음
export function SourceForm({ empNo, quote, closed, ...on }: Props) {
  const path = `/quotes/${encodeURIComponent(quote.quoteId)}/source-selection`
  const files = pickableOf(quote)
  const open = !closed && !!files.length
  const { box, saving, status, hidden, save, say } = useQuoteSave(path, open, on)
  const [picked, setPicked] = useState(() => unsentOf(empNo, path)) // 저장하는 중에 닫았다 열어도 무엇을 골랐는지 앎
  const [picking, setPicking] = useState(!!picked)
  const id = useId()
  const again = quote.status === 'EXTRACT_FAILED' ? 'PDF를 골라 다시 읽기' : '다른 PDF로 읽기'
  const ready = files.some((c) => c.rawDocId === picked) // 그사이 고를 수 없게 된 PDF는 보내지 않음
  const pick = (rawDocId: string) => {
    setPicked(rawDocId)
    keepUnsent(empNo, path, rawDocId)
  }
  const toggle = (next: boolean) => {
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    setPicking(next)
    pick('')
    say()
  }
  const done = (isNew?: boolean) => {
    setPicking(false)
    pick('')
    return isNew ? '고른 PDF로 새 견적을 읽기 시작했어요. 새 견적은 위에 나와요.' : '고른 PDF로 견적을 읽기 시작했어요.'
  }
  useEffect(() => { // 응답을 받지 못했어도 고른 PDF로 바뀌었으면 저장된 것
    if (saving || !picked || quote.sourceDocId !== picked || quote.status === 'EXTRACT_FAILED') return
    if (box.current?.contains(document.activeElement)) box.current.focus({ preventScroll: true })
    say(done())
  }, [quote, saving])
  const send = () => {
    if (!ready) return
    save(() => api('PUT', path, { body: { rawDocId: picked } }), 'PDF를', '골랐는지 확인하지 못했어요. 다시 골라도 결과가 같아요.', () => done(isRead(quote)))
  }

  if (hidden) return null
  return (
    <section className="fix" ref={box} tabIndex={-1} aria-label={`${titleOf(quote)} 견적서 고르기`}>
      {open && !picking && !quote.sourceSelectionRequired && <p><button type="button" className="link" aria-label={`${titleOf(quote)} ${again}`} onClick={() => toggle(true)}>{again}</button></p>}
      {open && (picking || quote.sourceSelectionRequired) && (
        <form className="link-form" aria-label="견적서 고르기" onSubmit={(e) => { e.preventDefault(); send() }}>
          <fieldset disabled={saving}>
            <legend>어느 PDF가 견적서인가요?</legend>
            {files.map((c) => <label className="choice" key={c.rawDocId}><input className="chk" type="radio" name={id} checked={picked === c.rawDocId} onChange={() => { pick(c.rawDocId); say() }} />{c.name}</label>)}
          </fieldset>
          {isRead(quote) && <p className="muted">고른 PDF로 새 견적을 만들어요. 지금 견적은 이전 견적으로 남고 비교와 ERP 전송에 쓰이지 않아요.</p>}
          {status}
          <div className="fix-acts">
            <button type="submit" className="btn btn-pri" disabled={saving || !ready}>이 PDF로 읽기</button>
            {!quote.sourceSelectionRequired && <button type="button" className="btn btn-sec" disabled={saving} onClick={() => toggle(false)}>그만두기</button>}
          </div>
        </form>
      )}
      {!(open && (picking || quote.sourceSelectionRequired)) && status}
    </section>
  )
}
