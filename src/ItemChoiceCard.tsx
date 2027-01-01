import { useState } from 'react'
import { api, type ApiError } from './api'
import { Card } from './Card'
import { isPicked, nameOf, resultOf, type Draft, type DraftLine, type Item, type ItemChoice } from './draft'
import { standingOf } from './submit'
import { useResult } from './useResult'

const LOST = '구매요청 초안을 확인하지 못했어요. 품목을 다시 말씀해 주세요.'

type Props = {
  choice: ItemChoice
  purchaseRequestId?: string
  line?: DraftLine
  stale: boolean // 같은 품목의 새 후보가 아래에 나옴
  ended: boolean // 등록했거나 취소한 구매요청
  waiting: boolean // 등록 결과를 기다리는 중
  draft?: Draft // 최신 내용을 불러왔을 때만 있음
  locked: boolean // 답변을 받는 중이거나 다른 품목을 저장하는 중
  versions: Map<string, number>
  readDraft: (purchaseRequestId: string) => Promise<Draft>
  onSaved: (purchaseRequestId: string, purchaseRequestLineId: string, saved: { versionNo: number; line: Partial<DraftLine> }) => void
  onSaving: (saving: boolean) => void
  onSignedOut: () => void
}

// U-002 item.choice를 보여 주고, 고르면 U-014로 확정함
export function ItemChoiceCard({ choice, purchaseRequestId, line, stale, ended, waiting, draft, locked, versions, readDraft, onSaved, onSaving, onSignedOut }: Props) {
  const [done, setDone] = useState<{ title: string; saved: Pick<DraftLine, 'lineStatus' | 'erpQty' | 'erpUom' | 'holdReason'> } | null>(null)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const { box, live } = useResult<HTMLElement>(done ?? (status?.error && status))
  const name = nameOf(line)
  const found = choice.result === 'SINGLE' || choice.result === 'MULTIPLE'

  const pick = async (item: Item | null) => {
    const id = purchaseRequestId!
    const settle = (saved: Pick<DraftLine, 'lineStatus' | 'erpQty' | 'erpUom' | 'holdReason'>) => {
      setDone({ title: item ? `${[item.standardName, item.spec].filter(Boolean).join(' · ')} (${item.itemCode})` : `${name} · ERP 미등록 품목`, saved })
      setStatus(null)
    }
    onSaving(true)
    setStatus({ text: '저장하고 있어요.' })
    try {
      const path = `/purchase-requests/${encodeURIComponent(id)}/lines/${encodeURIComponent(choice.purchaseRequestLineId)}/item-selection`
      const saved = await api<{ versionNo: number; line: DraftLine }>('POST', path, { body: item ? { itemCode: item.itemCode } : { unregistered: true, candidatesChecked: found || undefined }, ifMatch: versions.get(id) })
      onSaved(id, choice.purchaseRequestLineId, saved)
      settle(saved.line)
    } catch (e) {
      const { code, message } = e as ApiError
      if (code === 'AUTH_REQUIRED') return onSignedOut()
      if (code === 'DRAFT_NOT_EDITABLE') {
        // 초안을 다시 읽어 고를 수 없는 상태면 버튼이 사라짐
        const now = await readDraft(id).catch((e: ApiError) => e.code)
        if (now === 'AUTH_REQUIRED') return onSignedOut()
        const closed = typeof now === 'object' && !standingOf(now, false).open
        return setStatus({ text: closed ? '저장하지 못했어요.' : '지금은 고칠 수 없어 저장하지 못했어요. 잠시 뒤 다시 골라 주세요.', error: true })
      }
      // 후보를 보여 주지 않고 미등록으로 표시하려 했는데 품목명만으로는 찾아지는 품목이 있음
      if (code === 'ITEM_AMBIGUOUS' && !item) return setStatus({ text: 'ERP에 이름이 비슷한 품목이 있어 미등록으로 표시하지 않았어요. 품목명으로 다시 찾아 달라고 말씀하신 뒤, 나온 품목 중에 맞는 것이 있는지 확인해 주세요.', error: true })
      if (code !== 'VERSION_MISMATCH') return setStatus({ text: message, error: true })
      // 앞선 저장이 됐는데 응답만 못 받았을 수도 있어 먼저 확인하고, 아니면 자동으로 다시 저장하지 않음
      const now = await readDraft(id).then((d) => d.lines.find((l) => l.purchaseRequestLineId === choice.purchaseRequestLineId), (e: ApiError) => e.code)
      if (now === 'AUTH_REQUIRED') return onSignedOut()
      if (typeof now === 'object' && isPicked(now, item?.itemCode)) settle(now)
      else setStatus({ text: typeof now === 'object' ? '그사이 구매요청 내용이 바뀌었어요. 확인하고 다시 골라 주세요.' : LOST, error: true })
    } finally {
      onSaving(false)
    }
  }

  const current = draft?.lines.find((l) => l.purchaseRequestLineId === choice.purchaseRequestLineId)
  const removed = !!draft && !current && !ended
  const again = !!done && !stale && !ended && !waiting && !removed
  // 고른 뒤 초안에서 수량을 고칠 수 있음
  const detail = done && (again && current?.needsReconfirm?.includes('erpItemCode') ? '고른 뒤에 내용이 바뀌었어요. 품목이 맞는지 다시 골라 주세요.' : resultOf(current ?? done.saved))
  const open = !done && !stale && !ended && !waiting && !removed && !!purchaseRequestId
  const prompt = stale ? '아래에 새로 찾은 결과가 있어요.'
    : removed ? '초안에서 삭제한 품목이에요.'
    : ended ? '등록했거나 취소한 구매요청이라 고를 수 없어요.'
    : waiting ? 'ERP의 등록 결과를 확인하는 중이라 지금은 고를 수 없어요.'
    : choice.result === 'LOOKUP_FAILED' ? 'ERP 품목을 조회하지 못했어요. 잠시 뒤 다시 찾아 달라고 말씀해 주세요.'
    : choice.result === 'FORBIDDEN' ? 'ERP 품목을 조회할 권한이 없어요. ERP 담당자에게 확인해 주세요.'
    : !purchaseRequestId ? LOST
    : choice.result === 'NONE' ? 'ERP에서 맞는 품목을 찾지 못했어요. 이름이나 규격을 더 자세히 말씀해 주시면 다시 찾아볼게요.'
    : choice.result === 'SINGLE' ? 'ERP에서 품목을 하나 찾았어요. 맞으면 눌러서 골라 주세요.'
    : '맞는 품목을 골라 주세요.'
  return (
    <Card title={`${name ?? '품목'} 고르기`} box={box}>
      <div className="card-body">
        {(!done || removed) && <p>{prompt}</p>}
        <div ref={live} role="status">
          {removed ? null : done ? <><p><b>{done.title}</b></p>{detail && <p className="note">{detail}</p>}</> : !stale && status && <p className={status.error ? 'err' : 'note'}>{status.text}</p>}
        </div>
      </div>
      {again && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={locked} onClick={() => { setDone(null); box.current!.focus() }}>다시 고르기</button></div>}
      {/* 어느 품목인지 보여 줄 수 있을 때만 누르게 함 */}
      {open && choice.result === 'NONE' && name && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={locked} onClick={() => void pick(null)}>ERP 미등록 품목으로 표시</button></div>}
      {open && found && (
        <>
          <ul className="picks">
            {choice.items.map((i) => (
              <li key={i.itemCode}><button type="button" disabled={locked} onClick={() => void pick(i)}><b>{i.standardName}</b><span><span className="mono">{i.itemCode}</span>{[i.spec, i.orderUnit].map((t) => t && ` · ${t}`)}</span></button></li>
            ))}
          </ul>
          <div className="card-note">찾는 품목이 없으면 이름이나 규격을 더 자세히 말씀해 주세요.{name && ' 그래도 없으면 아래 버튼을 눌러 ERP 미등록 품목으로 표시해 주세요.'}</div>
          {name && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={locked} onClick={() => void pick(null)}>해당 품목 없음</button></div>}
        </>
      )}
    </Card>
  )
}
