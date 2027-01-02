import { apiPage, ApiError } from './api.ts'

export type HoldAction = { type: 'HOLD' | 'RESUME'; target: string; scope: 'LINE' | 'PR' }
// U-023 중 보류와 재개의 기록. 구매요청 전체의 기록에는 품목 ID가 없음
export type HoldRecord = { kind: string; purchaseRequestLineId?: string; createdAt: string; actorKind: string; actor: string | null; detail?: { reason?: string } }
export type HoldDone = { text?: string; error?: string; signedOut?: true }

// 처리하는 중인 대상. 패널이나 화면을 새로 열어도 진행과 결과를 이어 보고, 끝나기 전에 또 보내지 않게 함
export const applying = new Map<string, { type: HoldAction['type']; done: Promise<HoldDone> }>()
// 이 탭에서 방금 처리한 대상. 늦은 조회가 처리하기 전으로 되돌리지 않게 함
export const applied = new Map<string, HoldRecord>()

// 명세(U-002)에 정한 모양만 받음. 다른 안내는 답변 문장으로 충분함
export const isHold = (a: { type?: unknown; target?: unknown; scope?: unknown }): a is HoldAction =>
  (a.type === 'HOLD' || a.type === 'RESUME') && typeof a.target === 'string' && (a.scope === 'LINE' || a.scope === 'PR')

// 카드에 품목명을 보여 줄 수 없어, 한 답변에 품목이 둘 이상이면 품목 버튼을 만들지 않음
export function pressable(holds: HoldAction[]) {
  const lines = new Set(holds.filter((h) => h.scope === 'LINE').map((h) => h.target))
  return lines.size > 1 ? holds.filter((h) => h.scope === 'PR') : holds
}

// U-121~U-124
export const pathOf = ({ target, scope }: Pick<HoldAction, 'target' | 'scope'>, type: HoldAction['type']) =>
  `/${scope === 'LINE' ? 'purchase-request-lines' : 'purchase-requests'}/${encodeURIComponent(target)}/${type === 'HOLD' ? 'hold' : 'resume'}`

export const nameOf = (scope: HoldAction['scope']) => scope === 'LINE' ? '이 품목' : '구매요청 전체'
export const doneOf = ({ type, scope }: HoldAction, reapprovals = 0) =>
  `${nameOf(scope)}${scope === 'LINE' ? '을' : '를'} ${type === 'HOLD' ? '보류' : '재개'}했어요.${reapprovals ? ` 그사이 내용이 바뀐 ${reapprovals}건은 다시 승인해야 진행돼요.` : ''}`

// U-022는 둘 중 하나만 보류돼도 onHold라, 어느 쪽인지 기록에서 가림
export async function readHolds(requestId: string, lineId: string, signal: AbortSignal) {
  const read = async (kind: HoldAction['type']) => {
    const all: HoldRecord[] = []
    let cursor: string | null = null
    do {
      const query: string = new URLSearchParams({ purchaseRequestLineId: lineId, kind, ...(cursor && { cursor }) }).toString()
      const page = await apiPage<HoldRecord>(`/purchase-requests/${encodeURIComponent(requestId)}/audit-trail?${query}`, { signal })
      if (page.partial) throw new ApiError('UNKNOWN', '')
      all.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    return all
  }
  return (await Promise.all([read('HOLD'), read('RESUME')])).flat()
}

// 지금 걸려 있는 보류. lineId가 없으면 구매요청 전체
export function heldBy(records: HoldRecord[], lineId?: string, own?: HoldRecord) {
  const last = [...records.filter((r) => r.purchaseRequestLineId === lineId), ...own ? [own] : []].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
  return last?.kind === 'HOLD' ? last : undefined
}
