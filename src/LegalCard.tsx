import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { api } from './api'
import { Card } from './Card'
import { factsOf, legalOf, legalRefusedOf, ratingOf, type Review } from './legal'
import type { Mail } from './mail'
import { keepUnsent, unsentOf } from './unsent'
import { useTask } from './useTask'

export function LegalResult({ review }: { review: Review }) {
  const { text, mark } = ratingOf(review)
  return (
    <>
      <p><span className={`v ${mark}`}><b>{text}</b></span></p>
      <p className="pre">{review.reasonText}</p>
      {!!review.missingInfo.length && <><h3 className="panel-sec">더 확인할 정보</h3><ul className="dots">{review.missingInfo.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
      {review.revisionSuggestion && <><h3 className="panel-sec">고쳐 쓸 내용</h3><p className="pre">{review.revisionSuggestion}</p></>}
      {!!review.facts.length && <><h3 className="panel-sec">검토에 쓴 거래 내용</h3><dl className="kv">{factsOf(review.facts).map((f) => <Fragment key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></Fragment>)}</dl></>}
      <h3 className="panel-sec">근거 조문</h3>
      {!review.legalRefs.length && <p>찾은 근거가 없어요.</p>}
      {!!review.legalRefs.length && (
        <ul className="evs">
          {review.legalRefs.map((r) => (
            <li className="ev" key={r.legalChunkId}>
              <b>{[r.docTitle, r.articleNo].filter(Boolean).join(' ')}</b>
              <details><summary>조문 보기</summary><p className="quote pre">{r.excerpt}</p></details>
              <cite>{r.effectiveDate ? `${r.effectiveDate} 기준` : '기준일 확인 안 됨'} · {r.docVersion}{/^https?:\/\//.test(r.sourceUrl ?? '') && <> · <a className="link" href={r.sourceUrl!} target="_blank" rel="noreferrer">원문 보기</a></>}</cite>
            </li>
          ))}
        </ul>
      )}
      <p className="note muted">법률 자문이 아니라 참고용 검토예요.</p>
    </>
  )
}

const HALTED = '법률 근거를 끝까지 검토하지 못했어요. 다시 검토해 주세요.'

type Props = {
  empNo: string
  name: string
  path: string
  mail: Mail
  writable: boolean
  locked: boolean
  onReviewing: (reviewing: boolean) => void
  onAccepted: () => void // 서버가 앞 결과를 지움
  onChanged: () => void
  onRefused: (text: string) => void // 메일을 다시 읽으면 이 카드가 새로 만들어지거나 사라져 메일 카드에서 알림
  onAck: (note: string) => void
  onLeave: () => void // 초점을 둔 채 이 카드가 사라짐
  onStay: () => void
  onSignedOut: () => void
}

// U-079, U-080. 단가를 낮춰 달라는 메일의 법률 근거. 검토도 사유 확인도 발송 승인이 아님
export function LegalCard({ empNo, name, path, mail, writable, locked, onReviewing, onAccepted, onChanged, onRefused, onAck, onLeave, onStay, onSignedOut }: Props) {
  const target = `${path}/legal-review`
  const kept = `${target} ${mail.draftVersionId}` // 메모는 그 판의 검토 결과를 보고 쓴 것임
  const [note, setNote] = useState(() => unsentOf(empNo, kept))
  const write = (text: string) => {
    setNote(text)
    keepUnsent(empNo, kept, text)
  }
  const box = useRef<HTMLElement>(null)
  const id = useId()
  const now = () => api<Mail>('GET', path, { signal: AbortSignal.timeout(10_000) })
  const { task, stuck: ended, start, recheck } = useTask<true>(target, {
    unsure: '법률 근거 검토가 끝났는지 확인하지 못했어요.',
    halted: HALTED,
    refusedOf: (e) => {
      const refused = legalRefusedOf(e)
      if (!refused.lost) onRefused(refused.text)
      return refused
    },
    onAccepted,
    onEnd: onChanged,
    onSignedOut,
    scope: mail.draftVersionId, // 검토하는 동안 고치면 새 판은 따로 검토함
    isHeld: async () => !!(await now()).holdReason,
    hasResult: async () => {
      const m = await now()
      return m.draftVersionId !== mail.draftVersionId || !!m.legalReview
    },
  })
  const reviewing = !!task
  useEffect(() => {
    onReviewing(reviewing)
    return () => onReviewing(false)
  }, [reviewing])
  useEffect(() => { if (ended?.paused) onChanged() }, [ended?.paused]) // 다른 곳에서 보류했으면 아직 모름
  useEffect(() => { if (ended?.taken || ended?.paused && !mail.holdReason) recheck() }, [mail]) // 재개했거나, 이어받은 작업의 결과가 나왔을 수 있음
  useLayoutEffect(() => {
    const me = box.current!
    return () => { if (me.contains(document.activeElement)) onLeave() }
  }, [])
  const inside = !!box.current?.contains(document.activeElement)
  useLayoutEffect(() => { if (inside && document.activeElement === document.body) box.current!.focus({ preventScroll: true }) }) // 쓰던 칸이나 버튼이 사라짐

  const { asking, elsewhere, again, needsAck, acked } = legalOf(mail)
  useEffect(() => { if (task?.taskRunId || acked || !mail.legalReview) write('') }, [mail]) // 다시 검토하거나 확인을 마쳤으면 앞 결과의 메모를 새 결과에 쓰지 않음
  const review = task ? null : mail.legalReview
  const waiting = !!mail.holdReason && (!ended || !!ended.paused) // 보류해서 기다림
  const stuck = ended && !(task && waiting) && (ended.recheck || ended.text === HALTED && !review) ? ended : undefined
  const act = (go: () => void) => {
    onStay()
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    go()
  }
  const request = () => act(() => start({ versionNo: mail.versionNo, payloadHash: mail.payloadHash }, true))
  const first = asking && !elsewhere

  return (
    <Card title={`${name} 법률 근거 검토`} meta="AI 검토" box={box}>
      <div className="act">
        {review && <div className="card-body stack"><LegalResult review={review} />{again && writable && <p className="note">{acked ? '다시 검토하면 지금 결과와 사유 확인이 없어져요.' : '다시 검토하면 지금 결과가 없어져요.'}</p>}</div>}
        <div className="card-note" role="status">
          {task && !stuck && <p>{waiting ? '보류 중이라 법률 근거를 검토하지 않고 있어요. 재개하면 검토해요.' : '법률 근거를 검토하고 있어요.'}</p>}
          {stuck && <p className="err">{stuck.text}</p>}
          {!task && !stuck && elsewhere && <p>검토를 요청했고 아직 결과가 없어요.</p>}
          {!task && !stuck && first && <p>단가를 낮춰 달라는 내용이 있어서 보내기 전에 법률 근거를 검토해야 해요.</p>}
          {!task && acked && <p>사유를 확인했어요.</p>}
        </div>
        {needsAck && !task && writable && (
          <form className="card-form" aria-label={`${name} 검토 사유 확인`} onSubmit={(e) => { e.preventDefault(); if (!locked) act(() => onAck(note.trim())) }}>
            <div className="field wide">
              <label htmlFor={id + 'note'}>메모 (선택)</label>
              <textarea id={id + 'note'} rows={2} maxLength={1000} value={note} readOnly={locked} onChange={(e) => write(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-pri" disabled={locked}>사유를 확인했어요</button>
            <button type="button" className="btn btn-sec" disabled={locked} onClick={request}>다시 검토하기</button>
            <p className="note">확인한 뒤 메일을 따로 승인해야 나가요.</p>
          </form>
        )}
        <div className="card-foot">
          {task && ended?.recheck && <button type="button" className="btn btn-sec" onClick={() => act(recheck)}>검토 다시 확인</button>}
          {!task && elsewhere && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => act(onChanged)}>검토 결과 확인</button>}
          {!task && writable && (asking || again && !needsAck) && <button type="button" className={`btn ${first ? 'btn-pri' : 'btn-sec'}`} disabled={locked} onClick={request}>{first ? '법률 근거 검토하기' : '다시 검토하기'}</button>}
        </div>
      </div>
    </Card>
  )
}
