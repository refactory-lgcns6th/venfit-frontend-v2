import { useEffect, useRef, useState } from 'react'
import { Card } from './Card'
import { DeadlinePanel } from './DeadlinePanel'
import { MailCard } from './MailCard'
import type { Sync } from './nego'
import type { Aim } from './notifications'
import { ReplyPanel } from './ReplyPanel'
import { droppedOf, extendable, type Ask, type Dropped, type jobOf, type Rfq, type underway } from './rfq'

type Props = {
  empNo: string
  rfq?: Rfq | null
  sync: Sync
  vendors: ReturnType<typeof underway>
  changes: number // 대화에서 메일이 바뀌었을 수 있을 때마다 늘어남
  readOnly: boolean
  closed?: string // 끝난 업무면 그 이유
  jobs: (ReturnType<typeof jobOf> & { recheck: () => void })[] // 재문의, 협상
  onAsk: (ask: Ask, missingFields: string[]) => void
  aim?: Aim // 알림이 가리키는 견적
  panel?: string // 지금 열린 상세 패널. 한 번에 하나만 엶
  onPanel: (key?: string) => void
  onStay: () => void // 누른 뒤 카드가 길어져도 보던 곳이 밀리지 않게 함
  onSearchMore?: () => boolean // 추가 후보를 찾을 수 있을 때만 있음. 찾기 시작했는지 줌
  onSent: () => void // 업체의 상태가 바뀌었을 수 있음
  onRemove?: (vendor: { vendorId: number; vendorName: string }) => void // 초안을 보내기 전인 업체를 대상에서 뺌
  onAnswered: (rfqVendorId: string) => void // 업체의 질문에 답했다고 표시함
  onSignedOut: () => void
}

const keyOf = (draftId: string) => `mail-${draftId}`
const replyKey = (rfqVendorId: string) => `reply-${rfqVendorId}`
const DEADLINE = 'deadline'
const drops = new Map<string, Dropped>() // 목표가 바뀌어 보내지 못한 협상 메일. 곧 카드가 사라지고, 그사이 다른 대화에 다녀와도 까닭을 알게 화면 밖에 둠

// 견적요청한 업체의 상태와 메일. 할 일이 남은 메일은 카드로, 이미 보낸 메일은 전문만 보여 줌
export function RfqCard({ empNo, rfq, sync, vendors, changes, readOnly, closed, jobs, onAsk, aim, panel, onPanel, onStay, onSearchMore, onSent, onRemove, onAnswered, onSignedOut }: Props) {
  const shown = useRef(new Set<string>()) // 보낸 뒤에도 결과를 읽을 수 있게 한번 보인 메일은 화면을 떠날 때까지 둠
  const opener = useRef<HTMLElement>(null) // 패널을 닫으면 돌아갈 버튼
  const box = useRef<HTMLElement>(null)
  const [target, setTarget] = useState<Aim>() // 회신 패널에서 펼칠 견적. 버튼으로 다시 열면 펼치지 않음
  const [waited, aimed] = [useRef<{ aim: Aim; panel?: string }>(undefined), useRef<Aim>(undefined)]
  const [asking, nego] = jobs
  useEffect(() => { if (nego.writing) drops.delete(nego.writing) }, [nego.writing])
  const rows = vendors.map((v) => ({ ...v, mails: [
    ...v.draftId ? [{ draftId: v.draftId, open: v.open, what: '견적요청' as const }] : [],
    ...v.ask && asking.writing !== v.rfqVendorId ? [{ ...v.ask, what: '재문의' as const }] : [], // 쓰는 동안에는 바뀌기 전 내용이라 가림
    ...v.nego && nego.writing !== v.rfqVendorId ? [{ ...v.nego, what: '협상' as const }] : [],
  ] }))
  const mails = rows.flatMap((v) => v.mails.map((m) => ({ ...m, name: v.name, rfqVendorId: v.rfqVendorId, vendorId: v.vendorId, removable: v.removable && m.what === '견적요청' })))
  for (const m of mails) if (m.open) shown.current.add(m.draftId)
  const open = (key: string, by: HTMLElement) => {
    opener.current = by
    setTarget(undefined)
    onPanel(key)
  }
  const close = () => {
    onPanel()
    const back = opener.current?.isConnected ? opener : box // 보는 사이 버튼이 사라졌을 수 있음
    back.current?.focus({ preventScroll: true })
  }
  const replying = vendors.find((v) => v.mailed && replyKey(v.rfqVendorId) === panel)
  const lost = panel === DEADLINE ? !rfq || !vendors.length : /^(mail|reply)-/.test(panel ?? '') && !replying && !mails.some((m) => keyOf(m.draftId) === panel)
  useEffect(() => { if (lost) onPanel() }, [lost]) // 업체가 가려졌다 돌아와도 패널이 저절로 열려 쓰던 글을 끊지 않게 함
  // 아직 읽지 못했거나 옛 상태라 업체가 없으면 새로 읽을 때까지 기다림
  useEffect(() => {
    if (!aim || aimed.current === aim) return
    if (!vendors.some((v) => v.mailed && v.rfqVendorId === aim.rfqVendorId)) {
      if (sync === 'reading') waited.current = { aim, panel: waited.current?.aim === aim ? waited.current.panel : panel }
      else if (waited.current?.aim === aim) aimed.current = aim // 새로 읽어도 없거나 읽지 못함. 나중에 저절로 열리지 않게 함
      return
    }
    aimed.current = aim
    if (panel && waited.current?.aim === aim && panel !== waited.current.panel) return // 기다리는 사이 연 패널은 그대로 둠
    opener.current = null
    setTarget(aim)
    onPanel(replyKey(aim.rfqVendorId))
  }, [aim, rfq, sync])
  useEffect(() => { // 표를 읽은 뒤에 온 회신이나 보는 사이 읽은 견적을 표에도 반영함
    if (!replying) return
    onSent()
    return onSent
  }, [replying?.rfqVendorId])
  const waiting = extendable(rfq)
  if (!vendors.length) return null
  return (
    <>
      <Card title="견적요청" meta={`${vendors.length}곳`} box={box} linked={!!replying || panel === DEADLINE || mails.some(({ draftId }) => keyOf(draftId) === panel && !shown.current.has(draftId))}>
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th>상태</th><th><span className="sr">메일</span></th><th><span className="sr">회신</span></th></tr></thead>
            <tbody>
              {rows.map(({ vendorId, name, text, mails, rfqVendorId, mailed, needsReply }) => (
                <tr key={vendorId}>
                  <th scope="row" className="vname"><b>{name}</b></th>
                  <td>{text}{needsReply && <span className="sub">답변 필요</span>}</td>
                  <td>{mails.map(({ draftId, what }) => <button key={draftId} type="button" className="link" aria-pressed={keyOf(draftId) === panel} aria-label={`${name} ${what === '견적요청' ? '' : `${what} `}메일 전문 보기`} onClick={(e) => open(keyOf(draftId), e.currentTarget)}>{what === '견적요청' ? '메일' : what}</button>)}</td>
                  <td>{mailed && <button type="button" className="link" aria-pressed={replyKey(rfqVendorId) === panel} aria-label={`${name} 회신 보기`} onClick={(e) => open(replyKey(rfqVendorId), e.currentTarget)}>회신</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-foot">
          {!readOnly && !closed && !!waiting.length && <button type="button" className="btn btn-sec" aria-pressed={panel === DEADLINE} onClick={(e) => open(DEADLINE, e.currentTarget)}>{waiting.some((v) => v.overdue) ? '회신 마감 처리하기' : '회신 기한 늘리기'}</button>}
          {jobs.map(({ what, note, recheck }) => note?.again && <button key={what} type="button" className="btn btn-sec" aria-label={`${what} 초안 다시 확인`} onClick={() => { box.current!.focus({ preventScroll: true }); recheck() }}>다시 확인</button>)}
          <div role="status">
            {jobs.map(({ what, name, note }) => note && <p key={what} className={note.error ? 'err' : 'note'}>{name}: {note.text}</p>)}
            {droppedOf(drops, vendors).map(({ rfqVendorId, name, text }) => !(nego.of === rfqVendorId && nego.note) && <p key={rfqVendorId} className="err">{name}: {text}</p>)}
          </div>
        </div>
      </Card>
      {mails.map(({ name, what, draftId, rfqVendorId, vendorId, removable }) => (shown.current.has(draftId) || keyOf(draftId) === panel) && (
        <MailCard key={draftId} empNo={empNo} name={name} what={what} draftId={draftId} changes={changes} readOnly={readOnly} closed={closed} onlyPanel={!shown.current.has(draftId)} opened={keyOf(draftId) === panel}
          onOpen={(by) => open(keyOf(draftId), by)} onClose={close} onStay={onStay} onSent={onSent} onDropped={(text) => drops.set(rfqVendorId, { draftId, text })} onRemove={removable && onRemove ? () => onRemove({ vendorId, vendorName: name }) : undefined} onSignedOut={onSignedOut} />
      ))}
      {rfq && panel === DEADLINE && <DeadlinePanel key={rfq.rfqId} empNo={empNo} rfq={rfq} sync={sync} open={!readOnly && !closed} onSearchMore={onSearchMore} onChanged={onSent} onLeave={() => onPanel()} onClose={close} onSignedOut={onSignedOut} />}
      {rfq && replying && <ReplyPanel key={replying.rfqVendorId} empNo={empNo} rfqId={rfq.rfqId} {...replying} readOnly={readOnly} closed={!!closed} changes={changes} aim={target}
        asking={{ note: asking.of === replying.rfqVendorId ? asking.note : undefined, busy: !!asking.writing, unsent: !!replying.ask?.unsent, recheck: asking.recheck, start: (fields) => onAsk({ rfqVendorId: replying.rfqVendorId, before: replying.ask?.unsent ? undefined : replying.ask?.draftId }, fields) }}
        onAnswered={() => onAnswered(replying.rfqVendorId)} onChanged={onSent} onClose={close} onSignedOut={onSignedOut} />}
    </>
  )
}
