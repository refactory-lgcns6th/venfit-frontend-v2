import { useEffect, useId, useRef, useState } from 'react'
import { Card } from './Card'
import { MailCard } from './MailCard'
import { noticeNoteOf, noticeRefusedOf, noticeSeen, noticeWriting, type noticesOf, type Noticed } from './rfq'
import { keepUnsent, unsentOf } from './unsent'
import { useTask } from './useTask'

type Props = {
  empNo: string
  rfqId: string
  vendors: ReturnType<typeof noticesOf>
  changes: number // 대화에서 메일이 바뀌었을 수 있을 때마다 늘어남
  reading: boolean // 업체의 상태를 다시 읽는 중
  unread: boolean // 업체의 상태를 읽지 못함
  panel?: string // 지금 열린 상세 패널. 한 번에 하나만 엶
  onPanel: (key?: string) => void
  onStay: () => void
  onChanged: () => void // 업체의 상태를 다시 읽음
  onSignedOut: () => void
}

export const noticeKey = (draftId?: string) => `notice-${draftId}`

// U-125. 삭제로 끝난 업무에서 견적요청을 보냈던 업체에 알리는 메일. 초안만 만들고 승인은 메일 카드에서 함
export function NoticeCard({ empNo, rfqId, vendors, changes, reading, unread, panel, onPanel, onStay, onChanged, onSignedOut }: Props) {
  const path = `/rfqs/${encodeURIComponent(rfqId)}/notice-drafts`
  const [picked, setPicked] = useState<string[]>([])
  const [reason, setReason] = useState(() => unsentOf(empNo, path))
  const [made, setMade] = useState<Noticed>() // 방금 초안을 만든 업체
  const shown = useRef(new Set<string>()) // 보낸 뒤에도 결과를 읽을 수 있게 한번 보인 메일은 화면을 떠날 때까지 둠
  const opener = useRef<HTMLElement>(null) // 패널을 닫으면 돌아갈 버튼
  const box = useRef<HTMLElement>(null)
  const id = useId()
  const write = (text: string) => {
    setReason(text)
    keepUnsent(empNo, path, text)
  }
  const { task, stuck, start, recheck } = useTask<string[]>(path, {
    unsure: '통지 메일 초안을 다 썼는지 확인하지 못했어요.',
    halted: '통지 메일 초안을 끝까지 쓰지 못했어요. 다시 만들어 주세요.',
    refusedOf: noticeRefusedOf,
    onEnd: (ids) => {
      if (ids) {
        setPicked([])
        write('')
      }
      setMade(ids && { ids })
      onChanged()
    },
    onSignedOut,
  })
  useEffect(() => { if (!reading) setMade((m) => m && (unread ? { ...m, seen: true } : noticeSeen(m, vendors))) }, [reading])

  const writing = task?.about ?? noticeWriting(made)
  const free = vendors.filter((v) => v.pickable && !writing.includes(v.rfqVendorId))
  const chosen = task ? [] : free.filter((v) => picked.includes(v.rfqVendorId)).map((v) => v.rfqVendorId)
  const mails = vendors.flatMap((v) => v.draftId && !writing.includes(v.rfqVendorId) ? [{ ...v, draftId: v.draftId }] : []) // 쓰는 동안에는 바뀌기 전 내용이라 가림
  for (const m of mails) if (m.open) shown.current.add(m.draftId)
  const note = stuck ? { text: stuck.text, error: true, again: stuck.recheck }
    : writing.length ? { text: `${writing.length}곳의 통지 메일 초안을 쓰고 있어요.` }
      : made && noticeNoteOf(made, vendors, unread)
  const open = (key: string, by: HTMLElement) => {
    opener.current = by
    onPanel(key)
  }
  const close = () => {
    onPanel()
    const back = opener.current?.isConnected ? opener : box // 보는 사이 버튼이 사라졌을 수 있음
    back.current?.focus({ preventScroll: true })
  }
  return (
    <>
      <Card title="통지 메일" meta={`${vendors.length}곳`} box={box} linked={mails.some(({ draftId }) => noticeKey(draftId) === panel && !shown.current.has(draftId))}>
        <div className="card-body"><p>견적요청을 보낸 업체에 업무가 끝났다고 메일로 알릴 수 있어요.</p></div>
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th>통지 메일</th><th><span className="sr">전문</span></th></tr></thead>
            <tbody>
              {vendors.map(({ rfqVendorId, name, text, draftId, pickable }) => {
                const busy = writing.includes(rfqVendorId)
                return (
                  <tr key={rfqVendorId}>
                    <th scope="row" className="vname">{pickable
                      ? <label className="pick"><input className="chk" type="checkbox" aria-label={`${name}에 알리기`} checked={busy || chosen.includes(rfqVendorId)} disabled={busy || !!task} onChange={(e) => setPicked(e.target.checked ? [...picked, rfqVendorId] : picked.filter((x) => x !== rfqVendorId))} /><b>{name}</b></label>
                      : <b>{name}</b>}</th>
                    <td>{busy ? stuck ? '확인 안 됨' : '초안 쓰는 중' : text}{chosen.includes(rfqVendorId) && draftId && <span className="sub">다시 만들면 새 내용으로 바뀌어요.</span>}</td>
                    <td>{draftId && !busy && <button type="button" className="link" aria-pressed={noticeKey(draftId) === panel} aria-label={`${name} 통지 메일 전문 보기`} onClick={(e) => open(noticeKey(draftId), e.currentTarget)}>메일</button>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {chosen.length > 0 && (
          <form id={id} className="card-form" aria-label="통지 메일 초안" onSubmit={(e) => {
            e.preventDefault()
            if (reading) return
            onStay()
            box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
            if (mails.some((m) => chosen.includes(m.rfqVendorId) && noticeKey(m.draftId) === panel)) onPanel() // 곧 가려질 메일
            setMade(undefined)
            start({ rfqVendorIds: chosen, reason: reason.trim() }, chosen)
          }}>
            <div className="field">
              <label htmlFor={id + 'why'}>업체에 알릴 사유</label>
              <input id={id + 'why'} required pattern=".*\S.*" title="사유를 써 주세요." maxLength={500} autoComplete="off" value={reason} onChange={(e) => write(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault() }} />
            </div>
          </form>
        )}
        {vendors.some((v) => v.pickable || v.unsent) && <div className="card-note"><p>이 메일이 ERP의 견적요청을 취소하지는 않아요. ERP에서 취소하기 전에 보내 주세요.</p></div>}
        <div className="card-foot">
          {chosen.length > 0 && <button type="submit" form={id} className="btn btn-pri" aria-disabled={reading /* 저절로 다시 읽어도 초점을 잃지 않게 잠그지 않음. 보내기는 폼이 막음 */}>{chosen.length}곳 통지 메일 초안 만들기</button>}
          {note?.again && <button type="button" className="btn btn-sec" aria-label="통지 메일 초안 다시 확인" onClick={() => {
            onStay()
            box.current!.focus({ preventScroll: true })
            recheck()
            onChanged()
          }}>다시 확인</button>}
          <div role="status">
            {note && <p className={note.error ? 'err' : 'note'}>{note.text}</p>}
            {!note && free.length > 0 && !chosen.length && <p className="note">알릴 업체를 골라 주세요.</p>}
          </div>
        </div>
      </Card>
      {mails.map(({ name, draftId }) => (shown.current.has(draftId) || noticeKey(draftId) === panel) && (
        <MailCard key={draftId} empNo={empNo} name={name} what="통지" draftId={draftId} changes={changes} readOnly={false /* 끝난 업무의 대화는 읽기 전용이지만 통지 메일은 보낼 수 있음 */} onlyPanel={!shown.current.has(draftId)} opened={noticeKey(draftId) === panel}
          onOpen={(by) => open(noticeKey(draftId), by)} onClose={close} onStay={onStay} onSent={onChanged} onSignedOut={onSignedOut} />
      ))}
    </>
  )
}
