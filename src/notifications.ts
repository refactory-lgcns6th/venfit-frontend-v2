import type { Conversation } from './api'

// 이벤트 이름과 알림 종류가 같음(U-032). RECOMMEND_DONE은 추천이 실패하거나 중단돼도 옴
export const KINDS: Record<string, string> = {
  NEW_PR: '새 구매요청',
  PR_REGISTERED: '구매요청 등록',
  PR_DELETED: '구매요청 삭제',
  RECOMMEND_DONE: '업체 추천 결과',
  REPLY_STATUS: '견적 회신 현황',
  BUYER_REPLY_NEEDED: '답변이 필요한 업체 질문',
  SEND_LIMIT_REACHED: '메일 발송 한도 도달',
  LATE_QUOTE: '기한이 지나 온 견적',
  HUMAN_REVIEW: '확인이 필요한 일',
  UNROUTED_EVENT: '연결할 곳을 찾지 못한 일',
}
export type Notification = { notificationId: string; kind: string; message: string; targetRef?: { purchaseRequestLineIds?: string[]; quoteId?: string; draftId?: string } | null; purchaseRequestId?: string; createdAt: string; readAt?: string | null }

export const titleOf = (n: Notification) => KINDS[n.kind] ?? '알림'

// 대화 대신 여는 것. 구매요청 상세(U-021)나 ERP 전송 결과(U-097)
export type AlertDetail = { requestId: string; lineIds: string[] } | { draftId: string; prNo: string; here?: boolean /* 그 품목의 대화도 함께 엶 */ }
// 대화와 함께 여는 견적(U-070). 회신 패널은 업체마다 있어 업체도 알아야 함. 알림을 누를 때마다 새로 만듦
export type Aim = { quoteId: string; rfqVendorId: string }

// 여러 품목의 신규 구매요청은 대화를 찾지 않고 상세를 엶(U-031)
export function manyOf({ kind, purchaseRequestId, targetRef }: Notification): AlertDetail | undefined {
  const lineIds = targetRef?.purchaseRequestLineIds ?? []
  return kind === 'NEW_PR' && purchaseRequestId && lineIds.length > 1 ? { requestId: purchaseRequestId, lineIds } : undefined
}

// 이름이 같은 품목이 있어 행 ID로 구분함. 조회되지 않은 행은 삭제됐는지 알 수 없어 수만 셈
export function targetsOf(lines: { purchaseRequestLineId: string }[], ids: string[]) {
  const targets = new Set(ids)
  return { targets, missing: [...targets].filter((id) => !lines.some((l) => l.purchaseRequestLineId === id)).length }
}

// 품목마다 대화가 따로 있어, 알림이 한 품목을 가리키면 그 품목의 대화만 찾음(U-003)
export const lineOf = ({ targetRef }: Pick<Notification, 'targetRef'>) => targetRef?.purchaseRequestLineIds?.length === 1 ? targetRef.purchaseRequestLineIds[0] : undefined
export function searchOf(lineId: string | undefined, pr: { erpPrNo: string; lines: { purchaseRequestLineId: string; erpItemCode: string | null; itemName: string }[] }) {
  const line = pr.lines.find((l) => l.purchaseRequestLineId === lineId)
  return { prNo: pr.erpPrNo, ...(line && { itemName: line.itemName }), ...(line?.erpItemCode && { itemCode: line.erpItemCode }) }
}

// 이름이 겹치는 품목이 있어 여러 개가 나오면 대화마다 읽은 품목행(U-004)으로 하나를 고름
export function ownOf<T>(items: T[], reads: PromiseSettledResult<Pick<Conversation, 'currentStatus'>>[], lineId: string) {
  const own = items.filter((_, i) => {
    const r = reads[i]
    return r.status === 'fulfilled' && r.value.currentStatus.length === 1 && r.value.currentStatus[0].purchaseRequestLineId === lineId
  })
  return own.length === 1 ? own[0] : undefined
}

// 열 대화나, 열지 못한 이유. 전송(draftId)은 하나로 정해져 있어 대화를 고르지 못해도 그 결과를 엶
export function resultOf(prNo: string, lineId: string | undefined, { items, partial }: { items: { conversationId: string }[]; partial: boolean }, reads: Parameters<typeof ownOf>[1] = [], draftId?: string): { open: string; detail?: AlertDetail } | { detail: AlertDetail } | { note: string } {
  if (partial) return { note: `${prNo} 대화를 일부 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.` } // 하나만 왔어도 다른 대화가 더 있을 수 있음
  const found = items.length > 1 ? lineId && ownOf(items, reads, lineId) : items[0]
  if (!found && items.length && draftId) return { detail: { draftId, prNo } }
  return found ? { open: found.conversationId, ...(draftId && { detail: { draftId, prNo, here: true } }) } : { note: items.length ? `${prNo} 대화가 여러 개예요. 대화 찾기에서 PR 번호로 골라 주세요.` : `${prNo} 대화를 찾지 못했어요.` }
}

// 최근 순으로 둠. 읽음 처리보다 늦게 온 옛 응답이 다시 안 읽음으로 되돌리지 않게 함
export function merge(fresh: Notification[], old: Notification[]) {
  const rows = new Map(old.map((n) => [n.notificationId, n]))
  for (const n of fresh) rows.set(n.notificationId, { ...n, readAt: n.readAt ?? rows.get(n.notificationId)?.readAt })
  return [...rows.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

// 목록 아래 안내. 일부만 받았으면(gap) 비어 있어도 없다고 하지 않음
export const noteOf = (phase: 'loading' | 'idle' | 'failed', count: number, gap: string | null) =>
  phase === 'loading' ? '불러오는 중이에요.'
    : phase === 'failed' ? '알림을 불러오지 못했어요.'
      : gap !== null ? '일부 알림을 불러오지 못했어요.'
        : count ? undefined : '아직 알림이 없어요.'

// 더 보기로 이어 받을 자리. 기다리는 사이 자리가 바뀌었으면 그대로 두고,
// 새 첫 쪽이 가진 것과 이어지지 않으면(joined) 사이가 비어 있어 거기서부터 다시 받음
export const cursorAfter = (old: string | null, after: string, next: string | null, joined: boolean) =>
  after ? (old === after ? next : old) : joined ? old : next

const TOASTS = 3 // 한꺼번에 와도 화면을 덮지 않게 함. 나머지는 목록에 있음

// 누르려던 알림의 자리가 바뀌지 않게 새 알림은 뒤에 붙임. held면 있던 것을 밀어내지 않음
export function stack(all: Notification[], fresh: Notification[], held: boolean) {
  const next = [...all, ...fresh.slice(0, TOASTS).reverse()]
  return held ? next.slice(0, Math.max(all.length, TOASTS)) : next.slice(-TOASTS)
}
