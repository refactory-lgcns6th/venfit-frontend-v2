import { goneOf, type Gone } from './api.ts'
import { FINAL } from './submit.ts'

export type Progress = { status: string; stage?: string | null; /* 없으면 아직 모름 */ onHold?: boolean; deletedAt?: string; asOf?: string }
export type StageRead = { row?: Progress; failed?: true; gone?: Gone } // failed인데 row가 있으면 앞서 읽은 것

// U-022
export type LineStage = { stage?: string | null; onHold?: boolean; closedReason?: string; closedAt?: string }
export const ofLine = ({ stage = null, onHold, closedReason, closedAt }: LineStage, now = new Date()): Progress =>
  ({ status: closedReason ? 'DELETED' : 'REGISTERED', stage, onHold, deletedAt: closedAt, asOf: now.toISOString() })

// 만들고 있는 초안(U-010). readAt은 최신 내용을 마지막으로 읽은 때. 끝난 상태는 다시 읽지 못해도 바뀌지 않음
export const ofDraft = (status?: string, unread?: string, readAt?: string): StageRead | undefined =>
  !status ? undefined : !unread || FINAL.includes(status) ? { row: { status } } : { row: readAt ? { status, asOf: readAt } : undefined, failed: true }

// 다시 읽지 못하면 앞 결과를 남김. 볼 수 없게 됐으면 남기지 않음
export const missedStage = (old?: StageRead, code = ''): StageRead => {
  const gone = goneOf({ code }, '진행 단계를')
  return { row: gone ? undefined : old?.row, failed: true, gone }
}

const BUYING = { RECOMMEND: '업체 추천', RFQ: '견적 요청', REPLY: '업체 회신', COMPARE: '견적 비교', ERP_TRANSFER: 'ERP 전송' }
// 등록 상태마다 끝낸 단계 수
const REQUESTING: Record<string, number> = { DRAFTING: 0, ANSWER_WAIT: 0, CONFIRM_WAIT: 1, CORRECTION_WAIT: 1, SUBMITTING: 2, RESULT_WAIT: 2, REGISTERED: 3 }

// stage는 끝난 단계. 추천이 끝나기 전에는 null. 읽기 전이면 등록까지만, 모르는 값이면 아무 단계도 말하지 않음
export function stagesOf({ status, stage }: Pick<Progress, 'status' | 'stage'>) {
  if (status in REQUESTING && (status !== 'REGISTERED' || stage === undefined)) return { steps: ['요청 정리', '등록 확인', 'ERP 등록'], done: REQUESTING[status] }
  const at = Object.keys(BUYING).indexOf(stage!)
  return status === 'REGISTERED' && (stage === null || at >= 0) ? { steps: Object.values(BUYING), done: at + 1 } : undefined
}

// 구매요청 상세(U-021)의 품목마다 마지막으로 끝낸 단계. 추천이 끝나기 전에는 추천 실행의 상태를 봄
const RUN: Record<string, string> = { FAILED: '업체 추천 실패', STOPPED: '업체 추천 중단', DONE: '업체 추천 완료' }
export const progressOf = ({ stage, evalRunStatus }: { stage?: string | null; evalRunStatus?: string | null }) =>
  stage === null ? evalRunStatus ? RUN[evalRunStatus] ?? '업체 추천 진행 중' : '업체 추천 완료 전'
    : stage && stage in BUYING ? `${BUYING[stage as keyof typeof BUYING]} 완료` : '진행 단계를 확인할 수 없어요.'
