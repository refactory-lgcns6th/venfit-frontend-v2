import { useState } from 'react'
import { api, type ApiError } from './api'
import { Card } from './Card'
import { qtyText, savedOf, type ScopeConsent } from './consent'
import { useResult } from './useResult'

type Answer = 'AGREED' | 'DECLINED'

// 다시 눌러도 받아 주지 않아 답하기를 끝내는 오류
const CLOSED: Record<string, { title: string; note: string }> = {
  NOT_FOUND: { title: '이 질문에는 더 이상 답할 수 없어요.', note: '필요한 품목을 다시 말씀해 주세요.' },
  DRAFT_NOT_EDITABLE: { title: '이 대화의 구매요청을 지금은 고칠 수 없어 품목을 담지 못했어요.', note: '새 대화에서 필요한 품목을 다시 말씀해 주세요.' },
  RETENTION_EXPIRED: { title: '대화의 보존 기간이 지나 답할 수 없어요.', note: '새 대화에서 필요한 품목을 다시 말씀해 주세요.' },
}

type Props = {
  conversationId: string
  asked: ScopeConsent
  stale: boolean // 새 질문이 아래에 나옴
  locked: boolean // 답변을 받는 중이거나 저장하는 중
  onDraft: (purchaseRequestId: string, versionNo: number) => void
  onRefused: () => void // 이어진 초안을 고칠 수 없음. 다른 창에서 등록하거나 취소했을 수 있음
  onSaving: (saving: boolean) => void
  onSignedOut: () => void
}

// U-002 scope.consent.required를 보여 주고, 누를 때만 답을 저장함(U-015). 동의하기 전에는 초안이 없음
export function ConsentCard({ conversationId, asked, stale, locked, onDraft, onRefused, onSaving, onSignedOut }: Props) {
  const [done, setDone] = useState<{ title: string; note?: string } | null>(null)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const [unsure, setUnsure] = useState<Answer>() // 저장됐는지 모르는 답. 반대 답을 보내 엇갈리지 않게 같은 답만 다시 보냄
  const { box, live } = useResult<HTMLElement>(done ?? (status?.error && status))

  const answer = async (consent: Answer) => {
    onSaving(true)
    setStatus({ text: '저장하고 있어요.' })
    try {
      // 다른 창에서 이미 동의했으면 거절해도 동의한 결과가 옴
      const { consent: kept, purchaseRequestId, versionNo } = await api<{ consent: Answer; purchaseRequestId?: string; versionNo?: number }>('POST', `/chat/sessions/${encodeURIComponent(conversationId)}/scope-consent`, { body: { turnId: asked.turnId, consent } })
      setDone(kept === 'AGREED' ? { title: '용역을 빼고 구매요청 초안을 만들었어요.', note: `뺀 용역: ${asked.excludedServices.join(', ')}` } : { title: '이 요청은 접수하지 않았어요.', note: '필요한 품목이 있으면 다시 말씀해 주세요.' })
      if (purchaseRequestId) onDraft(purchaseRequestId, versionNo ?? 0)
    } catch (e) {
      const { code, message } = e as ApiError
      if (code === 'AUTH_REQUIRED') return onSignedOut()
      if (code === 'DRAFT_NOT_EDITABLE') onRefused()
      if (CLOSED[code]) return setDone(CLOSED[code])
      const lost = code === 'NETWORK' || code === 'UNKNOWN'
      if (lost) setUnsure(consent)
      setStatus({ text: lost ? '답이 저장됐는지 확인하지 못했어요. 한 번 더 눌러 주세요.' : message, error: true })
    } finally {
      onSaving(false)
    }
  }

  const asking = !done && !stale
  return (
    <Card title={asking ? '용역을 빼고 접수할까요?' : '용역 제외'} box={box}>
      {asking && (
        <dl className="card-body kv">
          <dt>접수할 품목</dt>
          <dd><ul className="lines">
            {asked.includedLines.map((l, i) => (
              <li key={i}><b>{l.itemName || l.rawText}</b> {qtyText(l)}{savedOf(l).map((s) => <small key={s}>{s}</small>)}{l.itemName && l.rawText !== l.itemName && <small>말씀하신 내용: {l.rawText}</small>}</li>
            ))}
          </ul></dd>
          <dt>빼는 용역</dt>
          <dd><ul className="lines">{asked.excludedServices.map((s, i) => <li key={i}>{s}</li>)}</ul></dd>
        </dl>
      )}
      {asking && <div className="card-note">용역은 벤핏에서 접수하지 않아요. 용역을 빼는 데 동의하면 위 품목만 초안으로 만들고, 동의하지 않으면 이 요청은 접수하지 않아요.</div>}
      <div className={done || stale || status ? 'card-body' : undefined} ref={live} role="status">
        {done ? <><p><b>{done.title}</b></p>{done.note && <p className="note">{done.note}</p>}</>
          : stale ? <p>아래에 새로 나온 질문에 답해 주세요.</p>
            : status && <p className={status.error ? 'err' : 'note'}>{status.text}</p>}
      </div>
      {asking && <div className="card-foot">
        {unsure !== 'DECLINED' && <button type="button" className="btn btn-pri" disabled={locked} onClick={() => void answer('AGREED')}>용역 빼고 접수하기</button>}
        {unsure !== 'AGREED' && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => void answer('DECLINED')}>접수하지 않기</button>}
      </div>}
    </Card>
  )
}
