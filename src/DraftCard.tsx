import { useEffect, useRef, useState } from 'react'
import { goneOf } from './api'
import { Card } from './Card'
import { type Draft, type DraftEdit, type DraftLine, type Pack } from './draft'
import { DraftItem } from './DraftItem'
import { DraftSubmit } from './DraftSubmit'
import { standingOf, type Result } from './submit'

type Props = {
  draft?: Draft // 없으면 아직 불러오는 중
  failed?: string // 최신 내용을 불러오지 못한 오류 코드
  hidden: boolean // 볼 수 없게 된 뒤로 다시 읽지 못함
  locked: boolean // 답변을 받는 중이거나 저장하는 중
  result?: Result // 등록하거나 취소한 결과
  onResult: (result?: Result) => void
  edit?: DraftEdit
  onEdit: (edit?: DraftEdit) => void
  packOf: (line: Draft['lines'][number]) => Pack
  onPack: (line: Draft['lines'][number], typed?: Partial<Pack>) => void
  onReload: (until?: (d: Draft) => boolean) => Promise<Draft | undefined>
  onSaved: (lineId: string, saved: { versionNo: number; line?: Partial<DraftLine> }) => void
  onSaving: (saving: boolean) => void
  onStatus: (seen?: { status: string; versionNo: number }) => void
  onSignedOut: () => void
}

// 대화로 정리한 구매요청 초안(U-010)
export function DraftCard({ draft, failed: code, hidden, locked, result, onResult, edit, onEdit, packOf, onPack, onReload, onSaved, onSaving, onStatus, onSignedOut }: Props) {
  const box = useRef<HTMLElement>(null)
  const failed = !!code
  const gone = code ? goneOf({ code }, '구매요청 초안을') : undefined
  const none = !draft || hidden
  const [removed, setRemoved] = useState('')
  const open = !!draft && standingOf(draft, failed, result).open
  const editing = (open || failed) && draft?.lines.some((l) => l.purchaseRequestLineId === edit?.lineId) ? edit : undefined
  // 열어 둔 확인 창이 숨은 채 화면을 막거나, 숨긴 버튼에 있던 초점이 화면 처음으로 가지 않게 함
  useEffect(() => {
    if (!gone || !draft) return
    box.current!.querySelector<HTMLDialogElement>('dialog[open]')?.close()
    if (document.activeElement === document.body || box.current!.contains(document.activeElement)) box.current!.focus({ preventScroll: true })
  }, [code])
  return (
    <Card title="구매요청 초안" meta={!none && `품목 ${draft.lines.length}개`} box={box}>
      <div className={none || gone ? 'card-body' : undefined} role="status">{none && !failed && <p className="note">구매요청 초안을 불러오고 있어요.</p>}{gone ? <p className="err">{gone.text}</p> : none && failed && <p className="err">구매요청 초안을 불러오지 못했어요.</p>}{!none && <span className="sr">구매요청 초안을 불러왔어요.</span>}</div>
      {/* 방금 만든 초안은 잠시 NOT_FOUND로 올 수 있어 다시 읽을 수 있게 함 */}
      {none && failed && code !== 'FORBIDDEN' && <div className="card-foot"><button type="button" className="btn btn-sec" onClick={() => { box.current!.focus(); void onReload() }}>다시 불러오기</button></div>}
      {/* 다시 볼 수 있을 때 등록 요청 키와 하던 일이 남아 있게, 지우지 않고 숨김 */}
      {draft && <div hidden={hidden}>
        <ul className="items">
          {draft.lines.map((l) => <DraftItem key={l.purchaseRequestLineId} draft={draft} line={l} open={open} outdated={failed} locked={locked} editing={editing} onEdit={(e) => { setRemoved(''); onEdit(e) }} pack={packOf(l)} onPack={(p) => onPack(l, p)} onReload={onReload} onSaved={onSaved} onRemoved={(text) => { setRemoved(text); box.current!.focus() }} onSaving={onSaving} onSignedOut={onSignedOut} />)}
        </ul>
        <div className="card-body" role="status">{removed && <p className="note">{removed}</p>}</div>
        <DraftSubmit draft={draft} outdated={failed} locked={locked} editing={!!editing} result={result} onResult={onResult} onReload={onReload} onSaving={onSaving} onStatus={onStatus} onSignedOut={onSignedOut} />
      </div>}
    </Card>
  )
}
