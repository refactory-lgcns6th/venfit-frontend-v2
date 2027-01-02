import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { Card } from './Card'
import { momentOf } from './format'
import { applyHold, busy, holdChanges, jobFor, jobOf, nameOf, pathOf, resumeOf, watchHolds, type HoldAction, type HoldJob } from './hold'
import { keepUnsent, unsentOf } from './unsent'

type Props = { empNo: string; action: HoldAction; onSignedOut: () => void }

// 보류와 재개는 담당자가 사유를 적고 누를 때만 적용됨(U-121~U-124). 진행과 결과는 부른 쪽이 보임
export function HoldForm({ empNo, action, autoFocus, onPress, onSignedOut }: Props & { autoFocus?: boolean; onPress: () => void }) {
  const { type, scope } = action
  const path = pathOf(action, type)
  const [typed, setTyped] = useState(() => unsentOf(empNo, path))
  const id = useId()
  const job = jobOf(action)
  const sent = job?.state === 'saving' || job?.state === 'unsure' // 결과를 알 때까지 보낸 사유를 바꾸지 않음
  const saving = busy(action)
  const reason = sent ? job.reason : typed
  const verb = type === 'HOLD' ? '보류' : '재개'
  return (
    <form className="hold-form" aria-label={`${nameOf(scope)} ${verb}`} onSubmit={(e) => {
      e.preventDefault()
      if (saving || !reason.trim()) return
      onPress() // 누른 버튼을 쓸 수 없게 되거나 이 칸이 사라짐
      void applyHold(empNo, action, reason, onSignedOut)
    }}>
      <p>{type === 'HOLD'
        ? '진행 중인 작업이 멈추고, 승인한 메일과 ERP 전송도 재개할 때까지 나가지 않아요. 이미 시작한 발송과 전송은 멈추지 않아요.'
        : scope === 'PR' ? '멈춘 곳부터 이어 가요. 따로 보류한 품목은 그대로 보류돼 있어요.' : '멈춘 곳부터 이어 가요. 구매요청 전체도 보류했다면 전체를 재개해야 이어져요.'}</p>
      <div className="field">
        <label htmlFor={id}>{verb} 사유</label>
        {/* 한글을 조합하는 중의 Enter로 적용되지 않게 함 */}
        <input id={id} value={reason} required readOnly={sent} autoFocus={autoFocus} autoComplete="off" onChange={(e) => { setTyped(e.target.value); keepUnsent(empNo, path, e.target.value) }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }} />
      </div>
      <button className="btn btn-pri" disabled={saving || !reason.trim()}>{nameOf(scope)} {verb}</button>
    </form>
  )
}

export const HoldStatus = ({ job, type, more }: { job?: HoldJob; type: HoldAction['type']; more?: string }) => (
  <div role="status">{job && <p className={job.state === 'saving' ? 'muted' : job.state === 'done' ? undefined : 'err'}>{job.state === 'saving' ? `${type === 'HOLD' ? '보류' : '재개'}하고 있어요.` : job.text}{more}</p>}</div>
)

// 채팅에서 부탁한 보류와 재개(U-002 action.suggested)
export function HoldCard({ empNo, action: asked, newer, onSignedOut }: Props & { newer?: HoldAction /* 같은 대상에 아래에 새로 나온 버튼 */ }) {
  useSyncExternalStore(watchHolds, holdChanges)
  const box = useRef<HTMLElement>(null)
  const [resuming, setResuming] = useState<HoldJob>() // 재개하기를 누른 보류
  const first = jobFor(asked, newer)
  const resume = resumeOf(asked, first)
  const resumed = resume && jobFor(resume, newer) // 패널에서 재개했어도 이 카드에 보임
  const opened = !!resume && !resumed && !newer && resuming === first
  const action = resume && (resumed || opened) ? resume : asked
  const job = action === asked ? first : resumed
  const shown = job ?? first // 재개 사유를 적는 동안에는 보류한 내용이 남음
  const old = !!newer && job?.state !== 'done' && job?.state !== 'unsure'
  return (
    <Card title={`${nameOf(action.scope)} ${action.type === 'HOLD' ? '보류' : '재개'}`} box={box}>
      <div className="card-body hold-body">
        {old && <p>아래에 새로 나온 버튼을 써 주세요.</p>}
        <HoldStatus job={shown} type={action.type} more={shown?.late && ` 그 뒤에 ${action.type === 'HOLD' ? '재개' : '보류'}했을 수 있으니 품목 대화의 '보류·재개'에서 지금 상태를 확인해 주세요.`} />
        {shown?.record && <p className="muted">{momentOf(shown.record.createdAt)} · {shown.record.detail?.reason ? `사유: ${shown.record.detail.reason}` : '사유는 확인할 수 없어요.'}</p>}
        {resume && action === asked && !newer && <button type="button" className="btn btn-sec" onClick={() => setResuming(first)}>재개하기</button>}
        {!old && job?.state !== 'done' && <HoldForm key={action.type} empNo={empNo} action={action} autoFocus={opened} onPress={() => box.current!.focus({ preventScroll: true })} onSignedOut={onSignedOut} />}
      </div>
    </Card>
  )
}
