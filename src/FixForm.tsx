import { useEffect, useId, useState } from 'react'
import { api } from './api'
import { alreadyMarked, fixable, lackOf, NAMES, onlyConfirm, patchOf, titleOf, type Fix, type Quote } from './quote'
import { keepUnsent, unsentOf } from './unsent'
import { useQuoteSave } from './useQuoteSave'

type Props = { empNo: string; quote: Quote; closed: boolean; onChanged: () => void; onGone: (text: string) => void; onSignedOut: () => void }

const UNITS: Record<string, string> = { finalAmount: ' (원)', unitPrice: ' (원)', leadTimeDays: ' (일)' }

// 견적 값을 근거와 함께 확인하거나 맞지 않다고 표시함(U-127). 원본은 남고 다시 고칠 수 있음. 같은 요청을 다시 보내도 결과가 같음
export function FixForm({ empNo, quote, closed, ...on }: Props) {
  const path = `/quotes/${encodeURIComponent(quote.quoteId)}/fields`
  const [kept, setKept] = useState<Fix | undefined>(() => JSON.parse(unsentOf(empNo, path) || 'null') ?? undefined) // 닫기 전에 쓰던 값
  const open = !closed && fixable(quote)
  const { box, saving, status, hidden, save, say } = useQuoteSave(path, open, on)
  const id = useId()
  const sureOnly = !!kept && onlyConfirm(quote, kept)
  const fix: Fix | undefined = sureOnly ? { ...kept, status: 'BUYER_CONFIRMED' } : kept
  const change = (next?: Fix) => {
    setKept(next)
    say()
    keepUnsent(empNo, path, next ? JSON.stringify(next) : '')
  }
  const toggle = (next?: Fix) => {
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    change(next)
  }
  useEffect(() => {
    if (saving || !kept || !alreadyMarked(quote, kept)) return
    if (box.current?.contains(document.activeElement)) box.current.focus({ preventScroll: true }) // 고칠 수 없는 견적이면 아직 칸이 없음
    change()
    say(`${NAMES[kept.name]}: 맞지 않는 값으로 표시돼 있어요.`)
  }, [quote, saving])
  const lack = fix && lackOf(fix)

  const send = () => {
    if (!fix || lack) return
    change(fix) // 저절로 정한 답도 남겨, 저장하는 사이 견적이 바뀌어도 같은 내용으로 다시 보냄
    save(() => api('PATCH', path, { body: patchOf(fix) }), '값을', '저장됐는지 확인하지 못했어요. 다시 저장해도 결과가 같아요.', () => {
      keepUnsent(empNo, path, '')
      setKept(undefined)
      return `${NAMES[fix.name]}: ${fix.status === 'MISMATCH' ? '맞지 않는 값으로 표시했어요.' : '확인한 값을 저장했어요.'} 비교표는 다시 계산해야 바뀌어요.`
    })
  }

  if (hidden) return null
  return (
    <section className="fix" ref={box} tabIndex={-1} aria-label={`${titleOf(quote)} 값 고치기`}>
      {open && !fix && <p><button type="button" className="link" aria-label={`${titleOf(quote)} 값 고치기`} onClick={() => toggle({ name: '', value: '', evidence: '' })}>값 고치기</button></p>}
      {open && fix && (
        <form className="link-form" aria-label="값 고치기" onSubmit={(e) => { e.preventDefault(); send() }}>
          <div className="field">
            <label htmlFor={id + 'name'}>고칠 항목</label>
            <select id={id + 'name'} value={fix.name} disabled={saving} onChange={(e) => change({ name: e.target.value, value: '', evidence: fix.evidence })}>
              <option value="" disabled>골라 주세요</option>
              {Object.entries(NAMES).map(([name, text]) => <option key={name} value={name}>{text}</option>)}
            </select>
          </div>
          {fix.name && !sureOnly && (
            <fieldset disabled={saving}>
              <legend>어떻게 고칠까요?</legend>
              <label className="choice"><input className="chk" type="radio" name={id} checked={fix.status === 'BUYER_CONFIRMED'} onChange={() => change({ ...fix, status: 'BUYER_CONFIRMED' })} />{fix.name === 'itemMatch' ? '요청한 품목과 같은 것을 확인했어요' : '맞는 값을 확인했어요'}</label>
              <label className="choice"><input className="chk" type="radio" name={id} checked={fix.status === 'MISMATCH'} onChange={() => change({ ...fix, status: 'MISMATCH' })} />{fix.name === 'itemMatch' ? '요청한 품목과 달라요' : '맞지 않는 값이에요'}</label>
            </fieldset>
          )}
          {fix.status === 'MISMATCH' && <p className="muted">맞는 값을 확인할 때까지 이 값은 비교와 계산에 쓰지 않아요.</p>}
          {sureOnly && fix.name === 'itemMatch' && <p>요청한 품목과 같은 것으로 확인해요.</p>}
          {fix.name && fix.status === 'BUYER_CONFIRMED' && fix.name !== 'itemMatch' && (
            <div className="field">
              <label htmlFor={id + 'value'}>확인한 값{UNITS[fix.name]}</label>
              {fix.name === 'leadTimeBasis' ? (
                <select id={id + 'value'} value={fix.value} disabled={saving} onChange={(e) => change({ ...fix, value: e.target.value })}>
                  <option value="" disabled>골라 주세요</option>
                  <option value="BUSINESS_DAYS">영업일</option>
                  <option value="CALENDAR_DAYS">달력일</option>
                </select>
              ) : (
                <input id={id + 'value'} type={['deliveryDate', 'validUntil'].includes(fix.name) ? 'date' : 'text'} inputMode={['finalAmount', 'unitPrice', 'quotedQty', 'moq', 'leadTimeDays'].includes(fix.name) ? 'decimal' : undefined} autoComplete="off" value={fix.value} readOnly={saving} onChange={(e) => change({ ...fix, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }} />
              )}
              {['deliveryDate', 'leadTimeDays'].includes(fix.name) && <p className="muted">납기일과 납기 일수는 확인한 쪽만 남아요.</p>}
              {fix.name === 'leadTimeBasis' && quote.deliveryDate && quote.leadTimeDays != null && <p className="muted">확인하면 납기 일수를 쓰고 납기일은 비워요.</p>}
            </div>
          )}
          <div className="field">
            <label htmlFor={id + 'evidence'}>확인한 근거</label>
            <textarea id={id + 'evidence'} rows={3} maxLength={1000} value={fix.evidence} readOnly={saving} onChange={(e) => change({ ...fix, evidence: e.target.value })} />
          </div>
          {lack && <p id={id + 'lack'} className="muted">{lack}</p>}
        </form>
      )}
      {status}
      {open && fix && (
        <div className="fix-acts">
          <button type="button" className="btn btn-pri" disabled={saving || !!lack} aria-describedby={lack && id + 'lack'} onClick={send}>저장</button>
          <button type="button" className="btn btn-sec" disabled={saving} onClick={() => toggle()}>그만두기</button>
        </div>
      )}
    </section>
  )
}
