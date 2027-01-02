import { useId, useRef, useState } from 'react'
import { askableOf, fixable, NAMES, titleOf, type Quote } from './quote'
import type { Note } from './rfq'

// 패널을 닫아도 초안을 쓰는 일이 이어지게 추천 카드가 들고 있음
export type Asking = {
  note?: Note // 이 업체에 물은 결과
  busy: boolean // 이 품목의 재문의 초안을 쓰는 중. 한 번에 한 업체만 함
  unsent: boolean // 아직 보내지 않은 초안이 있음
  start: (missingFields: string[]) => void
  recheck: () => void
}

// 빠졌거나 확인되지 않은 항목을 담당자가 골라 업체에 다시 묻는 메일의 초안을 만듦(U-074)
export function ReinquiryForm({ quote, asking: { note, busy, unsent, start, recheck } }: { quote: Quote; asking: Asking }) {
  const [picked, setPicked] = useState<string[]>() // 없으면 닫힘
  const box = useRef<HTMLElement>(null)
  const id = useId()
  const askable = fixable(quote) ? askableOf(quote) : []
  const chosen = askable.filter((a) => picked?.includes(a.name)).map((a) => a.name)
  const toggle = (names?: string[]) => {
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    setPicked(names)
  }
  if (!askable.length) return null
  return (
    <section className="fix" ref={box} tabIndex={-1} aria-label={`${titleOf(quote)} 업체에 다시 묻기`}>
      {/* 낭독기에는 대화의 견적요청 카드가 같은 말을 알림 */}
      {note && (busy || !picked) && <p className={note.error ? 'err' : 'muted'}>{note.text}</p>}
      {note?.again && (busy || !picked) && <p><button type="button" className="link" aria-label="재문의 초안 다시 확인" onClick={() => { toggle(picked); recheck() }}>다시 확인</button></p>}
      {busy && !note && <p className="muted">다른 업체의 재문의 초안이 끝난 뒤에 이 업체에 다시 물어볼 수 있어요.</p>}
      {!busy && !picked && <p><button type="button" className="link" aria-label={`${titleOf(quote)} 업체에 다시 묻기`} onClick={() => toggle(askable.filter((a) => a.needed).map((a) => a.name))}>업체에 다시 묻기</button></p>}
      {!busy && picked && (
        <form className="link-form" aria-label="업체에 다시 묻기" onSubmit={(e) => { e.preventDefault(); toggle(); start(chosen) }}>
          <fieldset>
            <legend>다시 물어볼 항목</legend>
            {askable.map(({ name }) => (
              <label className="choice" key={name}><input className="chk" type="checkbox" checked={picked.includes(name)} onChange={(e) => setPicked(e.target.checked ? [...picked, name] : picked.filter((x) => x !== name))} />{NAMES[name]}</label>
            ))}
          </fieldset>
          {unsent && <p>아직 보내지 않은 재문의 초안이 있어요. 다시 만들면 새 내용으로 바뀌어요.</p>}
          <p id={id} className="muted">초안만 만들어요. 대화에서 확인하고 승인하기 전에는 메일이 나가지 않아요. 재문의 메일은 업체마다 3번까지 보낼 수 있어요.</p>
          <div className="fix-acts">
            <button type="submit" className="btn btn-pri" disabled={!chosen.length} aria-describedby={id}>재문의 초안 만들기</button>
            <button type="button" className="btn btn-sec" onClick={() => toggle()}>그만두기</button>
          </div>
        </form>
      )}
    </section>
  )
}
