import { useEffect, useState } from 'react'
import { apiPage, type ApiError } from './api'
import { momentOf, whenOf } from './format'
import { missedStage, stagesOf, type Progress, type StageRead } from './stages'

// 대화 제목 아래의 구매 진행 단계
export function StageBar({ read: { row, failed, gone }, onAgain }: { read: StageRead; onAgain?: () => void }) {
  const stages = row && stagesOf(row)
  if (!stages && !failed && row?.status !== 'DELETED') return null
  const held = !!stages && !!row?.onHold
  return (
    <div className="progress">
      {row?.status === 'DELETED' && <span>ERP에서 삭제됨{row.deletedAt && ` · ${momentOf(row.deletedAt)}`}</span>}
      {stages && (
        <ol className={`stages${held ? ' held' : ''}`} aria-label="구매 진행 단계">
          {stages.steps.map((name, i) => (
            <li key={name} className={`stage${i < stages.done ? ' done' : i === stages.done ? ' now' : ''}`} aria-current={i === stages.done ? 'step' : undefined}>
              <i /><span>{name}</span><span className="sr">{i < stages.done ? '끝남' : i === stages.done ? '지금 단계' : '남음'}</span>
            </li>
          ))}
        </ol>
      )}
      {held && <span>보류 중</span>}
      {failed && <span role="status">{row?.asOf ? `${whenOf(row.asOf)} 기준 · 최신 단계를 불러오지 못했어요.` : gone?.text ?? '진행 단계를 불러오지 못했어요.'}</span>}
      {failed && (!gone || gone.again) && <button type="button" className="link" onClick={(e) => {
        e.currentTarget.closest('main')!.querySelector<HTMLElement>('.top')!.focus() // 누른 버튼이 사라짐
        onAgain?.()
      }}>다시 확인</button>}
    </div>
  )
}

// 등록한 구매요청의 단계(U-020). 여러 품목이면 가장 늦은 품목의 단계가 옴. 읽기 전에는 before를 보여 줌
export function RequestStage({ prNo, before, changes, onSignedOut }: { prNo: string; before?: StageRead; changes: number; onSignedOut: () => void }) {
  const [read, setRead] = useState<StageRead>()
  const [tries, setTries] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    apiPage<Progress & { erpPrNo: string }>(`/purchase-requests?${new URLSearchParams({ prNo })}`, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]) }).then(
      ({ items, partial }) => {
        const row = items.find((r) => r.erpPrNo === prNo)
        setRead((old) => row ? { row } : missedStage(old, partial ? undefined : 'NOT_FOUND')) // 볼 수 없게 된 구매요청은 목록에서 빠짐
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        setRead((old) => missedStage(old, e.code))
      },
    )
    return () => stop.abort()
  }, [prNo, changes, tries])
  const shown = read ?? (tries ? undefined : before)
  return shown && <StageBar read={shown} onAgain={() => {
    setRead((old) => old?.row && { row: old.row })
    setTries((n) => n + 1)
  }} />
}
