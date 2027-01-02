export type ConversationSummary = {
  conversationId: string
  lastActiveAt: string
  isReadOnly: boolean
  linkStatus: 'LINKED' | 'BEFORE_REGISTRATION' | 'ITEM_UNIDENTIFIED' | 'UNVERIFIED'
  prNos: string[]
  items: { itemCode: string | null; itemName: string }[]
  hasActiveWork: boolean
  temporary?: true // 화면이 먼저 넣은 새 대화. 서버 응답에는 없음
}

const LINK = { LINKED: '연결됨', BEFORE_REGISTRATION: '등록 전', ITEM_UNIDENTIFIED: '품목 미식별', UNVERIFIED: '연결 미확인' }
export const more = (list: string[], unit: string) => list.length > 1 ? `${list[0]} 외 ${list.length - 1}${unit}` : list[0]

export const titleOf = (c: ConversationSummary) => more(c.items.map((i) => i.itemName), '개') ?? (c.linkStatus === 'BEFORE_REGISTRATION' ? '새 대화' : '품목 미확인 대화')
export const prOf = (c: ConversationSummary) => more(c.prNos, '건')
export const linkOf = (c: ConversationSummary) => !c.prNos.length || c.linkStatus === 'UNVERIFIED' ? LINK[c.linkStatus] : undefined

// 업무가 모두 끝났거나 더 쓸 수 없는 대화. 아직 등록하지 않은 대화는 진행 중으로 봄
export const isDone = (c: ConversationSummary) => c.isReadOnly || (c.linkStatus === 'LINKED' && !c.hasActiveWork)

// 서버 시각은 UTC. 오늘은 시각, 그 전은 날짜로 보여 줌
export function whenOf(iso: string, now = new Date()) {
  const at = new Date(iso)
  const day = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  return day(at) === day(now)
    ? at.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' })
    : at.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', ...(day(at).slice(0, 4) !== day(now).slice(0, 4) && { year: 'numeric' }) })
}

export type Query = { field: 'itemName' | 'itemCode' | 'prNo'; text: string } | null
export const paramsOf = (query: Query, cursor?: string | null) => new URLSearchParams({ ...(query && { [query.field]: query.text }), ...(cursor && { cursor }) })

// 목록 아래 안내. 일부만 받았으면 비어 있어도 없다고 하지 않음
export const noteOf = ({ phase, count, partial, searching, error }: { phase: 'loading' | 'idle' | 'failed'; count: number; partial: boolean; searching: boolean; error: string }) =>
  phase === 'failed' ? error
    : phase === 'loading' ? (count ? undefined : '불러오는 중이에요.')
      : partial ? '일부 대화를 불러오지 못했어요.'
        : count ? undefined
          : searching ? '찾은 대화가 없어요.' : '아직 대화가 없어요.'

export const newRow = (conversationId: string, now = new Date()): ConversationSummary => ({ conversationId, lastActiveAt: now.toISOString(), isReadOnly: false, linkStatus: 'BEFORE_REGISTRATION', prNos: [], items: [], hasActiveWork: false, temporary: true })

// 답변이 끝난 뒤 첫 쪽을 다시 받았을 때. 찾는 중에는 보이는 행의 내용만 바꿈
export const refreshed = (fresh: ConversationSummary[], old: ConversationSummary[], searching: boolean) =>
  searching ? old.map((c) => fresh.find((f) => f.conversationId === c.conversationId) ?? c) : merge(fresh, old)

// 최근 순으로 둠. 임시 행은 컴퓨터 시계가 늦어도 맨 위에 둠. 늦게 온 응답이 더 새로운 행을 되돌리지 않게 하고, 임시 행은 항상 서버 행으로 바꿈
export function merge(fresh: ConversationSummary[], old: ConversationSummary[]) {
  const rows = new Map(old.map((c) => [c.conversationId, c]))
  for (const c of fresh) {
    const had = rows.get(c.conversationId)
    if (!had || had.temporary || had.lastActiveAt <= c.lastActiveAt) rows.set(c.conversationId, c)
  }
  return [...rows.values()].sort((a, b) => Number(!!b.temporary) - Number(!!a.temporary) || b.lastActiveAt.localeCompare(a.lastActiveAt))
}
