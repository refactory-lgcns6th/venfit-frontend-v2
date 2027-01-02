import { useId, useRef, useState } from 'react'
import { api, goneOf, type ApiError } from './api'
import { isRead, lackOf, lockedOf, NAMES, patchOf, titleOf, type Fix, type Quote } from './quote'
import { unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'

type Props = { empNo: string; quote: Quote; onChanged: () => void; onGone: (text: string) => void; onSignedOut: () => void }

// 값을 저장하는 중인 견적. 패널이나 화면을 새로 열면 끝난 뒤에 읽게 함
export const fixing = new Map<string, Promise<unknown>>()

const UNITS: Record<string, string> = { finalAmount: ' (원)', unitPrice: ' (원)', leadTimeDays: ' (일)' }

// 견적 값을 근거와 함께 확인하거나 맞지 않다고 표시함(U-127). 원본은 남고 다시 고칠 수 있음. 같은 요청을 다시 보내도 결과가 같음
export function FixForm({ empNo, quote, onChanged, onGone, onSignedOut }: Props) {
  const path = `/quotes/${encodeURIComponent(quote.quoteId)}/fields`
  const [kept, setKept] = useState<Fix | undefined>(() => JSON.parse(unsentOf(empNo, path) || 'null') ?? undefined) // 닫기 전에 쓰던 값
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<{ text: string; bad?: true }>()
  const box = useRef<HTMLElement>(null)
  const id = useId()
  // 이미 다르다고 나온 값을 다시 표시하면 본문과 PDF의 값이 지워짐. 읽지 못한 견적은 맞지 않다고 표시할 값이 없음
  const onlyConfirm = !isRead(quote) || quote.mismatches.some((m) => m.name === kept?.name)
  const fix: Fix | undefined = kept && onlyConfirm ? { ...kept, status: 'BUYER_CONFIRMED' } : kept
  const change = (next?: Fix) => {
    setKept(next)
    setResult(undefined)
    keepUnsent(empNo, path, next ? JSON.stringify(next) : '')
  }
  const toggle = (next?: Fix) => {
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    change(next)
  }
  const lack = fix && lackOf(fix)

  const save = async () => {
    if (!fix || lack || fixing.has(quote.quoteId)) return
    box.current!.focus({ preventScroll: true }) // 저장하는 동안 누른 버튼을 쓸 수 없음
    setSaving(true)
    setResult(undefined)
    const sent = api('PATCH', path, { body: patchOf(fix) }).finally(() => fixing.delete(quote.quoteId))
    fixing.set(quote.quoteId, sent.catch(() => {}))
    try {
      await sent
      keepUnsent(empNo, path, '')
      setKept(undefined)
      setResult({ text: `${NAMES[fix.name]}: ${fix.status === 'MISMATCH' ? '맞지 않는 값으로 표시했어요.' : '확인한 값을 저장했어요.'} 비교표는 다시 계산해야 바뀌어요.` })
    } catch (e) {
      const error = e as ApiError
      if (error.code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(error, '이 견적을')
      if (gone) return onGone(error.code === 'NOT_FOUND' ? gone.text : `값을 저장하지 못했어요. ${error.message}`)
      setResult({ text: unsure(error) ? '저장됐는지 확인하지 못했어요. 다시 저장해도 결과가 같아요.' : lockedOf(error, '값을'), bad: true })
    }
    setSaving(false)
    onChanged() // 저장하지 못했어도 그사이 견적이나 업무의 상태가 바뀌었을 수 있음
  }

  return (
    <section className="fix" ref={box} tabIndex={-1} aria-label={`${titleOf(quote)} 값 고치기`}>
      {!fix && <p><button type="button" className="link" aria-label={`${titleOf(quote)} 값 고치기`} onClick={() => toggle({ name: '', value: '', evidence: '' })}>값 고치기</button></p>}
      {fix && (
        <form className="link-form" aria-label="값 고치기" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <div className="field">
            <label htmlFor={id + 'name'}>고칠 항목</label>
            <select id={id + 'name'} value={fix.name} disabled={saving} onChange={(e) => change({ name: e.target.value, value: '', evidence: fix.evidence })}>
              <option value="" disabled>골라 주세요</option>
              {Object.entries(NAMES).map(([name, text]) => <option key={name} value={name}>{text}</option>)}
            </select>
          </div>
          {fix.name && !onlyConfirm && (
            <fieldset disabled={saving}>
              <legend>어떻게 고칠까요?</legend>
              <label className="choice"><input className="chk" type="radio" name={id} checked={fix.status === 'BUYER_CONFIRMED'} onChange={() => change({ ...fix, status: 'BUYER_CONFIRMED' })} />{fix.name === 'itemMatch' ? '요청한 품목과 같은 것을 확인했어요' : '맞는 값을 확인했어요'}</label>
              <label className="choice"><input className="chk" type="radio" name={id} checked={fix.status === 'MISMATCH'} onChange={() => change({ ...fix, status: 'MISMATCH' })} />{fix.name === 'itemMatch' ? '요청한 품목과 달라요' : '맞지 않는 값이에요'}</label>
            </fieldset>
          )}
          {fix.status === 'MISMATCH' && <p className="muted">맞는 값을 확인할 때까지 이 값은 비교와 계산에 쓰지 않아요.</p>}
          {onlyConfirm && fix.name === 'itemMatch' && <p>요청한 품목과 같은 것으로 확인해요.</p>}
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
                <input id={id + 'value'} type={['deliveryDate', 'validUntil'].includes(fix.name) ? 'date' : 'text'} inputMode={['finalAmount', 'unitPrice', 'quotedQty', 'moq', 'leadTimeDays'].includes(fix.name) ? 'decimal' : undefined} autoComplete="off" value={fix.value} readOnly={saving} onChange={(e) => change({ ...fix, value: e.target.value })} />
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
      <div role="status">
        {saving && <p className="muted">저장하고 있어요.</p>}
        {result && <p className={result.bad && 'err'}>{result.text}</p>}
      </div>
      {fix && (
        <div className="fix-acts">
          <button type="button" className="btn btn-pri" disabled={saving || !!lack} aria-describedby={lack && id + 'lack'} onClick={() => void save()}>저장</button>
          <button type="button" className="btn btn-sec" disabled={saving} onClick={() => toggle()}>그만두기</button>
        </div>
      )}
    </section>
  )
}
