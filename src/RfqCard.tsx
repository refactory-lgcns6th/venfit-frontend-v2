import { useEffect, useRef } from 'react'
import { Card } from './Card'
import { MailCard } from './MailCard'
import type { underway } from './rfq'

type Props = {
  empNo: string
  vendors: ReturnType<typeof underway>
  changes: number // 대화에서 메일이 바뀌었을 수 있을 때마다 늘어남
  readOnly: boolean
  closed?: string // 끝난 업무면 그 이유
  panel?: string // 지금 열린 상세 패널. 한 번에 하나만 엶
  onPanel: (key?: string) => void
  onStay: () => void // 누른 뒤 카드가 길어져도 보던 곳이 밀리지 않게 함
  onSent: () => void // 업체의 상태가 바뀌었을 수 있음
  onSignedOut: () => void
}

const keyOf = (draftId: string) => `mail-${draftId}`

// 견적요청한 업체의 상태와 메일. 할 일이 남은 메일은 카드로, 이미 보낸 메일은 전문만 보여 줌
export function RfqCard({ empNo, vendors, changes, readOnly, closed, panel, onPanel, onStay, onSent, onSignedOut }: Props) {
  const shown = useRef(new Set<string>()) // 보낸 뒤에도 결과를 읽을 수 있게 한번 보인 메일은 화면을 떠날 때까지 둠
  const opener = useRef<HTMLElement>(null) // 패널을 닫으면 돌아갈 버튼
  for (const v of vendors) if (v.draftId && v.open) shown.current.add(v.draftId)
  const open = (draftId: string, by: HTMLElement) => {
    opener.current = by
    onPanel(keyOf(draftId))
  }
  const lost = panel?.startsWith('mail-') && !vendors.some((v) => v.draftId && keyOf(v.draftId) === panel)
  useEffect(() => { if (lost) onPanel() }, [lost]) // 업체가 가려졌다 돌아와도 패널이 저절로 열려 쓰던 글을 끊지 않게 함
  if (!vendors.length) return null
  return (
    <>
      <Card title="견적요청" meta={`${vendors.length}곳`} linked={vendors.some(({ draftId }) => draftId && keyOf(draftId) === panel && !shown.current.has(draftId))}>
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th>상태</th><th><span className="sr">메일</span></th></tr></thead>
            <tbody>
              {vendors.map(({ vendorId, name, text, draftId }) => (
                <tr key={vendorId}>
                  <th scope="row" className="vname"><b>{name}</b></th>
                  <td>{text}</td>
                  <td>{draftId && <button type="button" className="link" aria-pressed={keyOf(draftId) === panel} aria-label={`${name} 메일 전문 보기`} onClick={(e) => open(draftId, e.currentTarget)}>메일</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {vendors.map(({ name, draftId }) => draftId && (shown.current.has(draftId) || keyOf(draftId) === panel) && (
        <MailCard key={draftId} empNo={empNo} name={name} draftId={draftId} changes={changes} readOnly={readOnly} closed={closed} onlyPanel={!shown.current.has(draftId)} opened={keyOf(draftId) === panel}
          onOpen={(by) => open(draftId, by)} onClose={() => { onPanel(); opener.current?.focus({ preventScroll: true }) }} onStay={onStay} onSent={onSent} onSignedOut={onSignedOut} />
      ))}
    </>
  )
}
