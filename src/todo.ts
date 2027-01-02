import { more } from './conversations.ts'
import { whenOf } from './format.ts'

// 기한이 급한 묶음부터(U-030)
const GROUPS = ['OVERDUE', 'DUE_TODAY', 'UPCOMING', 'NO_DUE'] as const
export type Task = { type: string; purchaseRequestId: string; purchaseRequestLineId?: string; vendorName?: string; dueAt?: string; onHold: boolean }
export type Briefing = { groups: Partial<Record<(typeof GROUPS)[number], Task[]>>; asOf: string }
export type Row = Task & { group: (typeof GROUPS)[number] }
export type PurchaseRequest = { erpPrNo: string; lines: { purchaseRequestLineId: string; itemName: string; closedAt?: string }[] }
export type MyRequest = { purchaseRequestId: string; erpPrNo: string; registeredAt: string | null /* 등록 직후에는 없음 */; itemNames: string[]; stage: string | null; onHold: boolean; deletedAt?: string; asOf: string }

// 화면에 보일 한 줄. ask가 없으면 누를 수 없음
export type Item = { id: string; title: string; pr?: string; sub: string; action: string; ask?: string; request?: string /* 상세를 열 구매요청 */ }

// 종류마다 [상태, 누를 말, 벤핏에게 물을 말]. 보여 달라고만 하고 승인이나 발송은 시키지 않음
const TYPES: Record<string, [string, string, string]> = {
  NEW_PR: ['새 구매요청', '내용 보기', '구매요청 내용을 보여 주세요'],
  RECOMMENDATION_IN_PROGRESS: ['추천 진행 중', '진행 보기', '업체 추천이 어디까지 됐는지 알려 주세요'],
  RECOMMENDATION_DONE: ['추천 완료', '업체 추천 보기', '업체 추천 결과를 보여 주세요'],
  RECOMMENDATION_FAILED: ['추천 실패', '이유 보기', '업체 추천이 왜 실패했는지 알려 주세요'],
  RECOMMENDATION_STOPPED: ['추천 중단', '이유 보기', '업체 추천이 왜 중단됐는지 알려 주세요'],
  REPLY_ARRIVED: ['업체 회신 도착', '회신 보기', '회신을 보여 주세요'],
  VENDOR_QUESTION: ['담당자 답변 필요', '질문 보기', '질문을 보여 주세요'],
  APPROVAL_PENDING: ['승인 대기', '내용 보기', '승인할 내용을 보여 주세요'],
  DEADLINE: ['업체 회신 대기', '현황 보기', '회신 현황을 알려 주세요'],
  VENDOR_SELECTION_PENDING: ['최종 업체 선정 대기', '견적 비교 보기', '견적 비교 결과를 보여 주세요'],
  HANDOFF_RESULT: ['ERP 전송 결과', '결과 보기', 'ERP 전송 결과를 알려 주세요'],
}
const STAGES: Record<string, string> = { RECOMMEND: '업체 추천 완료', RFQ: '견적 요청 완료', REPLY: '업체 회신 도착', COMPARE: '견적 비교 완료', ERP_TRANSFER: 'ERP 전송 완료' }

export const rowsOf = (b: Briefing) => GROUPS.flatMap((group) => (b.groups[group] ?? []).map((t): Row => ({ ...t, group })))
const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

// pr이 undefined면 읽는 중, null이면 읽지 못함. 어느 건인지 알 수 없으면 ask가 없음
export function taskItem(t: Row, pr: PurchaseRequest | null | undefined, now = new Date()): Item {
  const [label, action, ask] = TYPES[t.type] ?? ['확인할 일', '진행 보기', '진행 상황을 알려 주세요']
  // 끝난 품목도 통지 메일 승인이 남을 수 있어, 구매요청 전체를 가리킬 때만 뺌
  const lines = pr?.lines.filter((l) => t.purchaseRequestLineId ? l.purchaseRequestLineId === t.purchaseRequestLineId : !l.closedAt) ?? []
  const item = more(lines.map((l) => l.itemName), '개')
  const title = join(item, t.vendorName)
  return {
    id: join(t.type, t.purchaseRequestId, t.purchaseRequestLineId, t.vendorName),
    title: title || label,
    pr: pr?.erpPrNo,
    sub: join(title && label, t.dueAt && `기한 ${whenOf(t.dueAt, now)}${t.group === 'OVERDUE' ? ' 지남' : ''}`, t.onHold && '보류 중', !(pr && item) && (pr === undefined ? '구매요청 정보를 불러오는 중' : '구매요청 정보를 불러오지 못함')),
    action,
    ask: pr && item ? [pr.erpPrNo, item, t.vendorName, ask].filter(Boolean).join(' ') : undefined,
    request: pr ? t.purchaseRequestId : undefined,
  }
}

export const requestItem = (r: MyRequest, now = new Date()): Item => ({
  id: r.purchaseRequestId,
  title: more(r.itemNames, '개') ?? '품목 미확인',
  pr: r.erpPrNo,
  sub: join(r.deletedAt ? '삭제됨' : r.stage ? STAGES[r.stage] ?? '진행 단계를 확인할 수 없음' : '업체 추천 전', !r.deletedAt && r.onHold && '보류 중', r.registeredAt && `등록 ${whenOf(r.registeredAt, now)}`),
  action: '진행 보기',
  ask: `${r.erpPrNo} 진행 상황을 알려 주세요`,
})

// 불러오지 못한 할 일의 종류(U-030의 failedSources)
export const missedOf = (failed: string[]) => [...new Set(failed.map((type) => TYPES[type]?.[0] ?? '그 밖의 할 일'))].join(', ')

// 목록 아래 안내. 일부만 받았으면 비어 있어도 없다고 하지 않음. none은 할 일이 없을 때의 말, missed는 불러오지 못한 것
export const noteOf = ({ busy, error, partial, missed, count, none }: { busy: boolean; error: string; partial: boolean; missed?: string; count: number; none: string }) =>
  busy ? '불러오는 중이에요.'
    : error ? `불러오지 못했어요. ${error}`
      : partial ? `일부를 불러오지 못했어요. ${missed ? `확인하지 못한 것: ${missed}` : '빠진 것이 있을 수 있어요.'}`
        : count ? undefined : none
