import { useId, useRef, useState } from 'react'
import { whenOf } from './conversations'
import { lackingOf, nameOf, type Draft } from './draft'
import { cancelDraft, caughtUp, closedFrom, ENDED, FIX, standingOf, submissionOf, submitDraft, WAITING, type Result } from './submit'
import { useResult } from './useResult'

type Props = {
  draft: Draft
  outdated: boolean // 최신 내용을 불러오지 못함
  locked: boolean // 답변을 받는 중이거나 저장하는 중
  editing: boolean // 저장하지 않은 내용이 등록에서 빠지지 않게, 품목을 고치는 동안 버튼을 숨김
  result?: Result
  onResult: (result?: Result) => void
  onReload: (until?: (d: Draft) => boolean) => Promise<Draft | undefined>
  onSaving: (saving: boolean) => void
  onStatus: (seen?: { status: string; versionNo: number }) => void // 등록하거나 취소하면서 확인한 구매요청 상태. 등록 기록이 없으면 비움
  onSignedOut: () => void
}

const keys = new Map<string, string>() // 같은 버전을 다시 누르면 같은 요청이라 한 번만 등록됨. 카드가 새로 그려져도 남게 화면 밖에 둠

// 요청자가 여기서 누를 때만 ERP에 등록되거나 초안이 취소됨
export function DraftSubmit({ draft, outdated, locked, editing, result, onResult, onReload, onSaving, onStatus, onSignedOut }: Props) {
  const { purchaseRequestId, versionNo } = draft
  const [pressed, setPressed] = useState<number>() // 요청자가 버튼을 누를 때 보고 있던 버전
  const [status, setStatus] = useState<{ text: string; error?: boolean; lacking?: string[] } | null>(null)
  const ask = useRef<HTMLDialogElement>(null) // 취소할지 묻는 창
  const id = useId()
  const about = `${purchaseRequestId} ${versionNo}`
  const keyOf = () => {
    if (!keys.has(about)) keys.set(about, crypto.randomUUID())
    return keys.get(about)!
  }
  const { known, state, refused, waiting, unknown, fix, open, canSubmit, changed } = standingOf(draft, outdated, result, pressed)
  const { box, live } = useResult((status?.error && status) || known)

  const run = async (what: 'submit' | 'check' | 'cancel') => {
    onSaving(true)
    setPressed((before) => what === 'check' ? before ?? versionNo : versionNo)
    setStatus({ text: { submit: 'ERP에 등록하고 있어요.', check: '등록 결과를 확인하고 있어요.', cancel: '초안을 취소하고 있어요.' }[what] })
    try {
      const { failed, now } = what === 'submit' ? await submitDraft(purchaseRequestId, versionNo, keyOf())
        : what === 'cancel' ? await cancelDraft(purchaseRequestId) : { failed: undefined, now: await submissionOf(purchaseRequestId) }
      if (what === 'cancel' && failed && !now) {
        if (failed.code === 'DRAFT_NOT_EDITABLE') await onReload(closedFrom(draft))
        return setStatus({ text: `취소를 확인하지 못했어요. ${failed.message}`, error: true })
      }
      if (now) onStatus({ status: now.status, versionNo })
      if (failed) setStatus({ text: '최신 내용을 확인하고 있어요.' })
      // 이번 요청으로 등록되거나 취소된 것이 확실하지 않으면 다른 창에서 바꿨을 수 있어, 초안도 다시 읽고 그 버전에 결과를 묶음
      const moved = failed?.code === 'VERSION_MISMATCH' || failed?.code === 'ALREADY_REGISTERED'
      const pending = now?.status === 'SUBMITTING' || now?.status === 'RESULT_WAIT'
      const clean = what === 'submit' ? !failed : what === 'cancel' && now?.status === 'CANCELLED'
      const until = moved || now?.status === 'REGISTERED' ? (d: Draft) => caughtUp(d, draft, now) : now?.status === 'CORRECTION_WAIT' ? (d: Draft) => !WAITING.includes(d.status) : undefined
      const next = moved || (!clean && !pending) ? await onReload(until) : undefined
      const seen = next?.versionNo ?? versionNo
      // 다시 등록하다 실패하면 조회된 거절이 앞선 요청의 것일 수 있음. 같은 요청 키를 그대로 둠
      const earlier = refused && now?.status === 'CORRECTION_WAIT' && failed && !FIX[failed.code] && failed.code !== 'IDEMPOTENCY_CONFLICT'
      if (now && !earlier) {
        onResult({ ...now, versionNo: seen, failed: seen === versionNo || failed?.code === 'ERP_FORBIDDEN' ? failed : undefined, cancelling: what === 'cancel' || (what === 'check' && result?.cancelling) })
        setStatus((next ?? draft).status === 'REGISTERED' && now.status !== 'REGISTERED' ? { text: '구매요청 번호를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.', error: true } : null)
        if (now.status === 'CORRECTION_WAIT') keys.delete(about) // 등록되지 않은 것이 확인돼 새 요청으로 보냄
      } else {
        if (!now) {
          onResult(undefined)
          onStatus()
        }
        const lacking = failed?.code === 'MISSING_REQUIRED' ? lackingOf(next ?? draft, failed.details) : []
        setStatus({ text: lacking.length ? '등록에 필요한 내용이 빠졌거나 확인되지 않았어요. 아래 내용을 말씀해 주세요.' : failed?.message ?? '아직 등록되지 않았어요. 내용을 확인해 주세요.', error: true, lacking: lacking.length ? lacking : undefined })
      }
    } catch {
      onSignedOut() // 로그인이 끝난 오류만 여기로 옴
    } finally {
      onSaving(false)
    }
  }

  return (
    <div className="act" ref={box} tabIndex={-1} role="group" aria-label="ERP 등록과 취소">
      <div className="card-note" ref={live} role="status">
        {state === 'REGISTERED' && <p><b>ERP에 등록함{known?.erpPrNo && ` · ${known.erpPrNo}`}</b></p>}
        {state === 'REGISTERED' && result?.cancelling && <p className="note">이미 등록돼 여기서 취소할 수 없어요. 취소하려면 ERP에서 이 구매요청을 삭제해 주세요.</p>}
        {ENDED[state] && <p><b>{ENDED[state]}</b></p>}
        {!status && refused && <>
          <p><b>ERP에 등록되지 않았어요.</b></p>
          {known?.rejectReason && <p className="note">사유: {known.rejectReason}</p>}
          {known?.rejectedLines?.map((l) => <p key={l.purchaseRequestLineId} className="note">{nameOf(draft.lines.find((d) => d.purchaseRequestLineId === l.purchaseRequestLineId)) ?? '품목'}: {l.reason}</p>)}
          <p className="note">{fix || '고칠 내용이 있으면 말씀해 주시고, 없으면 다시 등록해 주세요.'}</p>
        </>}
        {!status && waiting && <>
          <p><b>ERP의 등록 결과를 아직 확인하지 못했어요.</b></p>
          {known?.cancelling && <p className="note">그래서 초안도 아직 취소하지 않았어요.</p>}
          <p className="note">이미 등록됐을 수 있어 다시 보내지 않아요.{known?.lastCheckedAt && ` 마지막 확인: ${whenOf(known.lastCheckedAt)}`}</p>
        </>}
        {!status && unknown && <p><b>등록 상태를 확인하지 못했어요.</b></p>}
        {changed && (!status || status.error) && <p className="err">초안이 바뀌었어요. 내용을 다시 확인하고 등록해 주세요.</p>}
        {status && !(status.error && (changed || ENDED[state] || (status.lacking && pressed !== versionNo))) && <>
          <p className={status.error ? 'err' : 'note'}>{status.text}</p>
          {status.lacking?.map((t) => <p key={t} className="note">{t}</p>)}
        </>}
        {outdated && <p className="err">최신 내용을 불러오지 못했어요. 위 내용은 예전 것일 수 있어요.</p>}
        {editing && open && <p className="note">고치던 내용을 저장하거나 돌아가면 {canSubmit ? '등록하거나 취소할' : '초안을 취소할'} 수 있어요.</p>}
      </div>
      <div className="card-foot">
        {outdated && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => { box.current!.focus(); void onReload() }}>다시 불러오기</button>}
        {!editing && canSubmit && <button type="button" className="btn btn-pri" disabled={locked} onClick={() => void run('submit')}>{refused ? 'ERP에 다시 등록' : 'ERP에 등록'}</button>}
        {(waiting || unknown) && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => void run('check')}>등록 결과 확인</button>}
        {state === 'REGISTERED' && !known?.erpPrNo && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => void run('check')}>구매요청 번호 확인</button>}
        {!editing && open && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => ask.current!.showModal()}>초안 취소</button>}
      </div>
      <dialog ref={ask} aria-labelledby={id}>
        <h2 id={id}>구매요청 초안을 취소할까요?</h2>
        <p>취소하면 되돌릴 수 없어요. 다시 필요하면 새로 요청해 주세요.</p>
        <button type="button" className="btn btn-sec" onClick={() => ask.current!.close()}>돌아가기</button>
        <button type="button" className="btn btn-pri" disabled={locked} onClick={() => { ask.current!.close(); void run('cancel') }}>초안 취소하기</button>
      </dialog>
    </div>
  )
}
