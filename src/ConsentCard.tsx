import { useState } from 'react'
import { api, type ApiError } from './api'
import { Card } from './Card'
import { qtyText, savedOf, type Answer, type Answered, type ScopeConsent } from './consent'
import { useResult } from './useResult'

// 다시 눌러도 받아 주지 않아 답하기를 끝내는 오류
const CLOSED: Record<string, { title: string; note: string }> = {
  NOT_FOUND: { title: '이 질문에는 더 이상 답할 수 없어요.', note: '필요한 품목을 다시 말씀해 주세요.' },
  DRAFT_NOT_EDITABLE: { title: '이 대화의 구매요청을 지금은 고칠 수 없어 품목을 담지 못했어요.', note: '새 대화에서 필요한 품목을 다시 말씀해 주세요.' },
  RETENTION_EXPIRED: { title: '대화의 보존 기간이 지나 답할 수 없어요.', note: '새 대화에서 필요한 품목을 다시 말씀해 주세요.' },
}

const LOST = '답이 저장됐는지 확인하지 못했어요. 한 번 더 눌러 주세요.'

type Props = {
  conversationId: string
  asked: ScopeConsent
  answered?: Answered // 다시 불러와 카드가 새로 그려져도 남게 App에 둠
  onAnswered: (answered: Answered) => void
  stale: boolean // 새 질문이 아래에 나옴
  locked: boolean // 답변을 받는 중이거나 저장하는 중
  onRefused: () => void // 이어진 초안을 고칠 수 없음. 다른 창에서 등록하거나 취소했을 수 있음
  onSaving: (saving: boolean) => void
  onSignedOut: () => void
}

// U-002 scope.consent.required를 보여 주고, 누를 때만 답을 저장함(U-015). 동의하기 전에는 초안이 없음
export function ConsentCard({ conversationId, asked, answered: { done, unsure } = {}, onAnswered, stale, locked, onRefused, onSaving, onSignedOut }: Props) {
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const [before] = useState(done) // 카드가 새로 그려질 때는 이미 본 결과로 화면을 옮기지 않음
  const { box, live } = useResult<HTMLElement>((done !== before && done) || (status?.error && status))

  const answer = async (consent: Answer) => {
    onSaving(true)
    setStatus({ text: '저장하고 있어요.' })
    onAnswered({ unsure: consent }) // 보내는 중에 다른 대화에 다녀와도 반대 답을 누르지 못하게 먼저 남김
    try {
      // 다른 창에서 이미 동의했으면 거절해도 동의한 결과가 옴
      const { consent: kept, purchaseRequestId, versionNo } = await api<{ consent: Answer; purchaseRequestId?: string; versionNo?: number }>('POST', `/chat/sessions/${encodeURIComponent(conversationId)}/scope-consent`, { body: { turnId: asked.turnId, consent } })
      onAnswered({ draft: purchaseRequestId ? { purchaseRequestId, versionNo: versionNo ?? 0 } : undefined, done: kept === 'AGREED' ? { title: '용역을 빼고 구매요청 초안을 만들었어요.', note: `뺀 용역: ${asked.excludedServices.join(', ')}` } : { title: '이 요청은 접수하지 않았어요.', note: '필요한 품목이 있으면 다시 말씀해 주세요.' } })
    } catch (e) {
      const { code, message } = e as ApiError
      if (code === 'AUTH_REQUIRED') return onSignedOut()
      if (code === 'DRAFT_NOT_EDITABLE') onRefused()
      if (CLOSED[code]) return onAnswered({ done: CLOSED[code] })
      const lost = code === 'NETWORK' || code === 'UNKNOWN'
      onAnswered({ unsure: lost ? consent : unsure }) // 저장되지 않은 것이 확실하면 누르기 전으로 되돌림
      setStatus({ text: lost ? LOST : message, error: true })
    } finally {
      onSaving(false)
    }
  }

  const shown = status ?? (unsure && { text: LOST, error: true })
  const asking = !done && (!stale || !!unsure) // 저장됐는지 모르면 새 질문이 나와도 같은 답을 다시 보낼 수 있어야 함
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
      <div className={done || !asking || shown ? 'card-body' : undefined} ref={live} role="status">
        {done ? <><p><b>{done.title}</b></p>{done.note && <p className="note">{done.note}</p>}</>
          : !asking ? <p>아래에 새로 나온 질문에 답해 주세요.</p>
            : shown && <p className={shown.error ? 'err' : 'note'}>{shown.text}</p>}
      </div>
      {asking && <div className="card-foot">
        {unsure !== 'DECLINED' && <button type="button" className="btn btn-pri" disabled={locked} onClick={() => void answer('AGREED')}>용역 빼고 접수하기</button>}
        {unsure !== 'AGREED' && <button type="button" className="btn btn-sec" disabled={locked} onClick={() => void answer('DECLINED')}>접수하지 않기</button>}
      </div>}
    </Card>
  )
}
