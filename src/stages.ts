import { goneOf, type Gone } from './api.ts'

export type Progress = { status: string; stage: string | null; onHold?: boolean; deletedAt?: string; asOf: string }
export type StageRead = { row?: Progress; failed?: true; gone?: Gone } // failed인데 row가 있으면 앞서 읽은 것

// U-022
export type LineStage = { stage?: string | null; onHold?: boolean; closedReason?: string; closedAt?: string }
export const ofLine = ({ stage = null, onHold, closedReason, closedAt }: LineStage, now = new Date()): Progress =>
  ({ status: closedReason ? 'DELETED' : 'REGISTERED', stage, onHold, deletedAt: closedAt, asOf: now.toISOString() })

// 다시 읽지 못하면 앞 결과를 남김. 볼 수 없게 됐으면 남기지 않음
export const missedStage = (old?: StageRead, code = ''): StageRead => {
  const gone = goneOf({ code }, '진행 단계를')
  return { row: gone ? undefined : old?.row, failed: true, gone }
}

const BUYING = { RECOMMEND: '업체 추천', RFQ: '견적 요청', REPLY: '업체 회신', COMPARE: '견적 비교', ERP_TRANSFER: 'ERP 전송' }
// 등록하기 전 상태마다 끝낸 단계 수
const REQUESTING: Record<string, number> = { DRAFTING: 0, ANSWER_WAIT: 0, CONFIRM_WAIT: 1, CORRECTION_WAIT: 1, SUBMITTING: 2, RESULT_WAIT: 2 }

// stage는 끝난 단계. 추천이 끝나기 전에는 null. 모르는 값이면 어느 단계인지 말하지 않음
export function stagesOf({ status, stage }: Pick<Progress, 'status' | 'stage'>) {
  if (status in REQUESTING) return { steps: ['요청 정리', '등록 확인', 'ERP 등록'], done: REQUESTING[status] }
  const at = Object.keys(BUYING).indexOf(stage!)
  return status === 'REGISTERED' && (stage === null || at >= 0) ? { steps: Object.values(BUYING), done: at + 1 } : undefined
}
