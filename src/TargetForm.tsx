import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { api, type ApiError } from './api'
import { changesOf, editOf, needsAck, rebased, refusedOf, type Edit, type Target, type Vendor } from './nego'
import { dateOf } from './rfq'
import { unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'
import { useQuoteSave } from './useQuoteSave'

const TARGET = { it: '이 협상 목표를', its: '협상의', refusedOf }
const ENDED = '협상을 끝냈어요.'

type Props = {
  empNo: string
  path: string
  vendor: Vendor
  now: Target
  top: RefObject<HTMLElement | null> // 누를 것이 모두 사라졌을 때 초점을 둘 곳
  readOnly: boolean // 끝난 업무이거나 업체를 선정함
  negotiating: boolean
  fresh: boolean // 목표와 협상 상태를 방금 읽음. 아니면 다시 읽는 중이거나 읽지 못함
  onChanged: () => void
  onGone: (text: string) => void
  onSignedOut: () => void
}

// 협상 목표를 고치고(U-076) 재확인하고(U-126) 승인하거나(U-077) 협상을 끝냄(U-081). 목표 승인은 메일 발송 승인이 아님
export function TargetForm({ empNo, path, vendor, now, top, readOnly, negotiating, fresh, ...on }: Props) {
  const open = !readOnly && negotiating
  const closing = `/rfq-vendors/${encodeURIComponent(vendor.rfqVendorId)}/negotiation-closure`
  const [edit, setEdit] = useState<Edit | undefined>(() => JSON.parse(unsentOf(empNo, path) || 'null') ?? undefined) // 닫기 전에 고치던 값
  const [reason, setReason] = useState(() => unsentOf(empNo, closing))
  const [asking, setAsking] = useState(false) // 묻는 동안 협상이 끝나도 창을 그대로 둠
  const { box, saving, status, said, hidden, save, say } = useQuoteSave(path, open, on, TARGET)
  const before = useRef(open)
  const trying = useRef<{ text: string; done: (now: Target, ended: boolean) => boolean }>(undefined) // 됐는지 모르는 일
  const sure = useRef<HTMLDialogElement>(null)
  const id = useId()

  const editing = open && edit ? rebased(edit, now) : undefined
  const changed = !!editing && Object.keys(changesOf(now, editing)).length > 0
  const change = (next?: Edit) => {
    setEdit(next)
    keepUnsent(empNo, path, next ? JSON.stringify(next) : '')
  }
  const write = (text: string) => {
    setReason(text)
    keepUnsent(empNo, closing, text)
  }
  const toggle = (next?: Edit) => {
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
    say()
    change(next)
  }

  // 응답을 받지 못했어도 다시 읽은 목표로 됐는지 알 수 있음
  const act = (send: () => Promise<unknown>, what: string, again: string, text: string, done: (now: Target, ended: boolean) => boolean, after?: () => void) => {
    trying.current = { text, done }
    save(() => send().catch((e: ApiError) => {
      if (!unsure(e) && e.code !== 'SUPERSEDED') trying.current = undefined // 되지 않은 것이 확실함
      throw e
    }), what, `${again} 지금 표시된 내용을 확인해 주세요.`, () => {
      trying.current = undefined
      after?.()
      return text
    })
  }
  // 협상을 다시 시작했으면 앞 협상의 결과를 지움
  useEffect(() => {
    if (!fresh) return // 협상 상태를 다시 읽기 전에는 방금 끝낸 결과를 앞 협상의 것으로 봄
    if (open && (!before.current || said === ENDED)) say()
    before.current = open
  }, [open, fresh])
  useEffect(() => {
    if (saving || !fresh) return
    if (editing?.sent && !changed) {
      if (box.current!.contains(document.activeElement)) box.current!.focus({ preventScroll: true }) // 쓰던 칸이 사라짐
      change()
      say('고친 목표를 저장했어요.')
    } else if (trying.current?.done(now, !readOnly && !negotiating /* 업무가 끝나 바꿀 수 없게 된 것은 협상을 끝낸 것이 아님 */)) say(trying.current.text)
    else return
    trying.current = undefined
  }, [now, open, saving, fresh])

  const saveEdit = (e: Edit) => {
    change({ ...e, sent: true })
    act(() => api('POST', path, { body: { baseDraftVersionId: now.draftVersionId, ...changesOf(now, e) } }), '목표를', '저장됐는지 확인하지 못했어요.', '고친 목표를 저장했어요.', () => false, () => change())
  }
  const acknowledge = () => act(() => api('POST', `/draft-versions/${encodeURIComponent(now.draftVersionId)}/fallback-review/acknowledge`, { body: { payloadHash: now.payloadHash } }),
    '목표의 확인 상태를', '확인한 것이 저장됐는지 모르겠어요.', '내용을 확인했다고 저장했어요.', (t) => t.draftVersionId === now.draftVersionId && !needsAck(t))
  // 이미 승인한 판이면 같은 승인을 돌려줌
  const approve = () => act(() => api('POST', `/negotiation-targets/${encodeURIComponent(now.draftVersionId)}/approve`, { body: {}, idempotencyKey: crypto.randomUUID() }),
    '목표의 승인 상태를', '승인됐는지 확인하지 못했어요.', '목표를 승인했어요.', (t) => t.draftVersionId === now.draftVersionId && t.status === 'DONE')
  // 이미 끝난 협상이면 앞서 끝낸 결과를 돌려줌
  const close = () => {
    sure.current!.close()
    const ended = () => {
      write('')
      change()
    }
    act(() => api('POST', closing, { body: { endReason: reason.trim() }, idempotencyKey: crypto.randomUUID() }), '협상 상태를', '협상이 끝났는지 확인하지 못했어요.', ENDED, (_, over) => over && (ended(), true), ended)
  }

  if (hidden && !asking) return null
  const lacks = now.missingInputs.length > 0
  const field = (key: 'amount' | 'date' | 'days') => ({ id: id + key, value: editing![key], readOnly: saving, required: !!editing!.was[key], autoComplete: 'off', onChange: (e: { target: { value: string } }) => change({ ...editing!, [key]: e.target.value, sent: undefined }) })
  // 저절로 다시 읽는 동안 버튼을 끄면 초점을 잃음
  const button = (work: () => void) => ({ type: 'button' as const, disabled: saving, 'aria-disabled': !fresh, onClick: () => { if (fresh) work() } })
  return (
    <section className="panel-part" ref={box} tabIndex={-1} aria-label="협상 목표 정하기">
      {editing && (
        <form className="link-form" id={id + 'form'} aria-label="목표 고치기" onSubmit={(e) => { e.preventDefault(); if (fresh && !saving && changed) saveEdit(editing) }}>
          {editing.base !== now.draftVersionId && <p>고치는 동안 저장된 목표가 바뀌었어요. 손대지 않은 칸은 바뀐 값으로 보여 드려요.</p>}
          <div className="field">
            <label htmlFor={id + 'amount'}>목표 금액 (원)</label>
            <input {...field('amount')} inputMode="numeric" pattern="[0-9,]*[1-9][0-9,]*" title="숫자로 써 주세요" />
          </div>
          <div className="field">
            <label htmlFor={id + 'date'}>목표 납기일</label>
            <input {...field('date')} type="date" min={editing.date === editing.was.date ? undefined : dateOf(new Date(Date.now() + 86_400_000)) /* 지난 날짜가 저장돼 있어도 다른 칸은 고칠 수 있게 함 */} max="2100-12-31" />
          </div>
          <div className="field">
            <label htmlFor={id + 'days'}>목표 납기 일수</label>
            <input {...field('days')} type="number" min={1} max={3650} step={1} />
          </div>
          <p className="muted">금액은 요청 수량 전체의 금액이에요. 납기는 날짜와 일수 중 하나만 있어도 돼요. 이미 정한 값은 비울 수 없어요.</p>
        </form>
      )}
      {status}
      {editing ? (
        <div className="fix-acts">
          <button type="submit" form={id + 'form'} className="btn btn-pri" disabled={saving || !changed} aria-disabled={!fresh}>저장</button>
          <button type="button" className="btn btn-sec" disabled={saving} onClick={() => toggle()}>그만두기</button>
        </div>
      ) : open && (
        <>
          <div className="fix-acts">
            {now.status !== 'DONE' && !lacks && (needsAck(now)
              ? <button {...button(acknowledge)} className="btn btn-pri">내용을 확인했어요</button>
              : <button {...button(approve)} className="btn btn-pri">목표 승인</button>)}
            <button {...button(() => toggle(editOf(now)))} className={`btn ${lacks ? 'btn-pri' : 'btn-sec'}`}>{lacks ? '목표 넣기' : '목표 고치기'}</button>
            <button {...button(() => { setAsking(true); sure.current!.showModal() })} className="btn btn-sec">협상 끝내기</button>
          </div>
          <p className="muted">목표를 승인해도 메일은 나가지 않아요.{now.status === 'DONE' && ' 고치면 다시 승인해야 하고, 보내지 않은 협상 메일 초안은 닫혀요.'}</p>
        </>
      )}
      <dialog ref={sure} aria-labelledby={id + 'ask'} onClose={() => { setAsking(false); if (!open) top.current!.focus({ preventScroll: true }) /* 창을 연 버튼이 사라짐 */ }} onKeyDown={(e) => e.stopPropagation() /* Esc가 패널까지 닫지 않게 함 */}>
        <h2 id={id + 'ask'}>{vendor.name} 협상을 끝낼까요?</h2>
        <p>승인하지 않은 목표와 아직 보내지 않은 협상 메일은 닫혀요. 이 업체의 최신 견적으로 최종 검토를 진행해요.</p>
        <form onSubmit={(e) => e.preventDefault()}>
          <div className="field">
            <label htmlFor={id + 'why'}>사유</label>
            <input id={id + 'why'} value={reason} autoFocus required maxLength={500} autoComplete="off" onChange={(e) => write(e.target.value)} />
          </div>
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="button" className="btn btn-pri" disabled={!reason.trim()} onClick={close}>협상 끝내기</button>
        </form>
      </dialog>
    </section>
  )
}
