import { useEffect, useId, useRef, useState } from 'react'
import { api, type ApiError } from './api'
import { Card } from './Card'
import { applied, applying, doneOf, nameOf, pathOf, type HoldAction, type HoldDone } from './hold'
import { unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'

type Props = {
  empNo: string
  action: HoldAction
  autoFocus?: boolean // 눌러서 연 칸이면 사유부터 적게 함
  onDone: (text: string) => void
  onChanged: () => void // 보류 상태가 바뀌었거나 다시 확인해야 함
  onSignedOut: () => void
}

// 결과를 모르는 요청을 같은 사유로 다시 보내면 한 번만 처리되게 같은 키를 씀
const keys = new Map<string, { reason: string; key: string }>()
const forget = (empNo: string, path: string) => {
  keys.delete(path)
  keepUnsent(empNo, path, '')
}
// 이미 그 상태가 됐으면 쓰던 사유와 키를 지움. 다음에 누르는 것은 새 요청임
export const settle = (empNo: string, { target, scope }: Pick<HoldAction, 'target' | 'scope'>, held: boolean) => {
  if (!applying.has(target)) forget(empNo, pathOf({ target, scope }, held ? 'HOLD' : 'RESUME'))
}

async function apply(empNo: string, action: HoldAction, reason: string): Promise<HoldDone> {
  const { type, target, scope } = action
  const path = pathOf(action, type)
  if (keys.get(path)?.reason !== reason) keys.set(path, { reason, key: crypto.randomUUID() })
  try {
    const { createdAt, reapprovalDraftIds } = await api<{ createdAt: string; reapprovalDraftIds?: string[] }>('POST', path, { body: { reason }, idempotencyKey: keys.get(path)!.key })
    for (const t of ['HOLD', 'RESUME'] as const) forget(empNo, pathOf(action, t))
    const record = { kind: type, purchaseRequestLineId: scope === 'LINE' ? target : undefined, createdAt, actorKind: 'USER', actor: empNo, detail: { reason } }
    applied.set(target, record)
    setTimeout(() => { if (applied.get(target) === record) applied.delete(target) }, 10_000)
    return { text: doneOf(action, reapprovalDraftIds?.length) }
  } catch (e) {
    const { code, message } = e as ApiError
    if (code === 'AUTH_REQUIRED') return { signedOut: true }
    if (code === 'LINE_CLOSED') return { text: message }
    if (code === 'NOT_RESUMABLE') return { text: '재개하지 않았어요. 이미 재개했거나 끝난 업무예요.' } // 둘은 서버 문장으로만 구분됨
    return { error: unsure(e as ApiError) ? `${type === 'HOLD' ? '보류' : '재개'}했는지 확인하지 못했어요. 다시 눌러도 한 번만 처리돼요.` : message }
  }
}

// 보류와 재개는 담당자가 사유를 적고 누를 때만 적용됨(U-121~U-124)
export function HoldForm({ empNo, action, autoFocus, onDone, onChanged, onSignedOut }: Props) {
  const { type, scope, target } = action
  const path = pathOf(action, type)
  const [reason, setReason] = useState(() => unsentOf(empNo, path))
  const [saving, setSaving] = useState(applying.has(target))
  const [error, setError] = useState<string>()
  const box = useRef<HTMLFormElement>(null)
  const id = useId()
  const verb = type === 'HOLD' ? '보류' : '재개'

  const follow = async () => {
    const doing = applying.get(target)
    if (!doing) return
    setSaving(true)
    setError(undefined)
    const { text, error, signedOut } = await doing.done
    if (signedOut) return onSignedOut()
    setSaving(false)
    setError(error)
    if (text) onDone(text)
    onChanged()
  }
  useEffect(() => void follow(), [])

  const press = () => {
    if (saving || !reason.trim()) return
    box.current!.focus({ preventScroll: true }) // 처리하는 동안 누른 버튼을 쓸 수 없음
    // 같은 대상을 다른 곳에서 처리하는 중이면 그 결과를 기다림
    if (!applying.has(target)) applying.set(target, { type, done: apply(empNo, action, reason.trim()).finally(() => applying.delete(target)) })
    void follow()
  }
  return (
    <form className="hold-form" ref={box} tabIndex={-1} aria-label={`${nameOf(scope)} ${verb}`} onSubmit={(e) => { e.preventDefault(); press() }}>
      <p>{type === 'HOLD'
        ? '진행 중인 작업이 멈추고, 승인한 메일과 ERP 전송도 재개할 때까지 나가지 않아요. 이미 시작한 발송과 전송은 멈추지 않아요.'
        : scope === 'PR' ? '멈춘 곳부터 이어 가요. 따로 보류한 품목은 그대로 보류돼 있어요.' : '멈춘 곳부터 이어 가요. 구매요청 전체도 보류했다면 전체를 재개해야 이어져요.'}</p>
      <div className="field">
        <label htmlFor={id}>{verb} 사유</label>
        {/* 한글을 조합하는 중의 Enter로 적용되지 않게 함 */}
        <input id={id} value={reason} required readOnly={saving} autoFocus={autoFocus && !saving} autoComplete="off" onChange={(e) => { setReason(e.target.value); keepUnsent(empNo, path, e.target.value) }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }} />
      </div>
      <div role="status">
        {saving && <p className="muted">{applying.get(target)?.type === 'RESUME' ? '재개하고 있어요.' : '보류하고 있어요.'}</p>}
        {error && <p className="err">{error}</p>}
      </div>
      <button className="btn btn-pri" disabled={saving || !reason.trim()}>{nameOf(scope)} {verb}</button>
    </form>
  )
}

// 채팅에서 부탁한 보류와 재개(U-002 action.suggested)
export function HoldCard({ stale, ...form }: Omit<Props, 'onDone'> & { stale: boolean /* 같은 대상의 새 버튼이 아래에 나옴 */ }) {
  const [done, setDone] = useState<string>()
  const box = useRef<HTMLElement>(null)
  const { type, scope } = form.action
  return (
    <Card title={`${nameOf(scope)} ${type === 'HOLD' ? '보류' : '재개'}`} box={box}>
      <div className="card-body">
        <div role="status">{done ? <p>{done}</p> : stale && <p>아래에 새로 나온 버튼을 써 주세요.</p>}</div>
        {!done && !stale && <HoldForm {...form} onDone={(text) => {
          if (box.current?.contains(document.activeElement)) box.current.focus({ preventScroll: true })
          setDone(text)
        }} />}
      </div>
    </Card>
  )
}
