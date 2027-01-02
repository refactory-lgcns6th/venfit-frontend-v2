import { useId, useState } from 'react'
import { missingOf, type Checked } from './transfer'

const typed = new Map<string, Checked>() // 닫았다 열어도 쓰던 값을 잃지 않게 카드 밖에 둠
const EMPTY: Checked = { receiptNo: '', same: false, note: '' }

// ERP에서 끝내 확인되지 않는 접수를 담당자가 확인한 결과로 정함(U-147). 되돌릴 수 없어서 버튼으로만 저장함
export function ReceiptForm({ receiptId, name, locked, onSave, onClose }: { receiptId: string; name: string; locked: boolean; onSave: (checked: Checked) => void; onClose: () => void }) {
  const [checked, setChecked] = useState(() => typed.get(receiptId) ?? EMPTY)
  const id = useId()
  const change = (more: Partial<Checked>) => {
    const next = { ...checked, ...more }
    setChecked(next)
    typed.set(receiptId, next)
  }
  const missing = missingOf(checked)
  return (
    <form className="card-form" aria-label={`${name} 접수 결과 직접 정하기`} onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }} onSubmit={(e) => { e.preventDefault(); if (!locked && !missing) onSave(checked) }}>
      <fieldset disabled={locked}>
        <legend>ERP에 {name}의 견적이 접수됐나요?</legend>
        <label className="pick"><input className="chk" type="radio" name={id} autoFocus checked={checked.received === true} onChange={() => change({ received: true })} />접수됐어요</label>
        <label className="pick"><input className="chk" type="radio" name={id} checked={checked.received === false} onChange={() => change({ received: false })} />접수되지 않았어요</label>
      </fieldset>
      {checked.received && (
        <>
          <div className="field wide">
            <label htmlFor={id + 'no'}>ERP에서 확인한 접수번호</label>
            <input id={id + 'no'} value={checked.receiptNo} readOnly={locked} maxLength={64} autoComplete="off" onChange={(e) => change({ receiptNo: e.target.value })} />
          </div>
          <fieldset disabled={locked}>
            <label className="pick"><input className="chk" type="checkbox" checked={checked.same} onChange={(e) => change({ same: e.target.checked })} />승인한 견적과 ERP에 접수된 내용이 같은 것을 확인했어요</label>
          </fieldset>
        </>
      )}
      <div className="field wide">
        <label htmlFor={id + 'note'}>확인한 근거</label>
        <textarea id={id + 'note'} rows={3} maxLength={500} value={checked.note} readOnly={locked} onChange={(e) => change({ note: e.target.value })} />
      </div>
      <p id={id + 'missing'} className="note">{missing ?? '정하면 되돌릴 수 없어요.'}</p>
      <button type="submit" className="btn btn-pri" disabled={locked || !!missing} aria-describedby={id + 'missing'}>이 결과로 정하기</button>
      <button type="button" className="btn btn-sec" disabled={locked} onClick={() => { typed.delete(receiptId); onClose() }}>그만두기</button>
    </form>
  )
}
