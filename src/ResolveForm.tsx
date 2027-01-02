import { useId } from 'react'
import { earliestOf, missingOf, seoulNow, type Found, type Send } from './mail'

type Props = { name: string; send: Send; found: Found; doing: boolean; locked: boolean; onChange: (found: Found) => void; onSave: () => void; onClose: () => void }

// ERP에서 끝내 확인되지 않는 발송을 담당자가 확인한 결과로 정함(U-148). 되돌릴 수 없어서 버튼으로만 저장함
export function ResolveForm({ name, send, found, doing, locked, onChange, onSave, onClose }: Props) {
  const id = useId()
  const change = (more: Partial<Found>) => onChange({ ...found, ...more })
  const missing = missingOf(found, send)
  return (
    <form className="card-form" aria-label={`${name} 발송 결과 직접 정하기`} onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() }} onSubmit={(e) => { e.preventDefault(); if (!locked && !missing) onSave() }}>
      <p className="note">ERP에서 계속 확인되지 않으면 직접 확인한 결과로 정할 수 있어요. 정하면 되돌릴 수 없어요.</p>
      <fieldset disabled={doing}>
        <legend>메일이 나갔나요?</legend>
        <label className="pick"><input className="chk" type="radio" name={id} checked={found.sent === true} onChange={() => change({ sent: true })} />나갔어요</label>
        <label className="pick"><input className="chk" type="radio" name={id} checked={found.sent === false} onChange={() => change({ sent: false })} />나가지 않았어요</label>
      </fieldset>
      {found.sent && (
        <div className="field wide">
          <label htmlFor={id + 'at'}>보낸 시각</label>
          <input id={id + 'at'} type="datetime-local" min={earliestOf(send)} max={seoulNow()} value={found.sentAt} readOnly={doing} onChange={(e) => change({ sentAt: e.target.value })} />
        </div>
      )}
      {found.sent && !send.externalRef && (
        <div className="field wide">
          <label htmlFor={id + 'no'}>ERP나 메일함에서 확인한 메일 번호</label>
          <input id={id + 'no'} value={found.messageId} readOnly={doing} maxLength={64} autoComplete="off" onChange={(e) => change({ messageId: e.target.value })} />
        </div>
      )}
      {found.sent === false && (
        <fieldset disabled={doing}>
          <label className="pick"><input className="chk" type="checkbox" checked={found.closed} onChange={(e) => change({ closed: e.target.checked })} /><span>ERP에 이 메일이 남아 있지 않거나 닫힌 것을 확인했어요<small>남아 있으면 나중에 나가서 업체가 메일을 두 번 받을 수 있어요.</small></span></label>
        </fieldset>
      )}
      <div className="field wide">
        <label htmlFor={id + 'note'}>확인한 근거</label>
        <textarea id={id + 'note'} rows={3} maxLength={500} value={found.note} readOnly={doing} onChange={(e) => change({ note: e.target.value })} />
      </div>
      {missing && <p id={id + 'missing'} className="note">{missing}</p>}
      <button type="submit" className="btn btn-pri" disabled={locked || !!missing} aria-describedby={missing && id + 'missing'}>이 결과로 정하기</button>
      <button type="button" className="btn btn-sec" disabled={doing} onClick={onClose}>그만두기</button>
    </form>
  )
}
