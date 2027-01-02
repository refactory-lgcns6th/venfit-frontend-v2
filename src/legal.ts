import type { ApiError } from './api'
import type { Mail } from './mail'
import { day, NAMES, won } from './quote.ts'
import { unsure } from './select.ts'
import type { Stuck } from './useTask'

// U-052의 legalReview
export type Review = {
  reviewRating: string
  reasonText: string
  requiresRiskAck: boolean
  facts: { name: string; value: string }[]
  revisionSuggestion?: string | null
  missingInfo: string[]
  legalRefs: { legalChunkId: string; articleNo: string | null; docTitle: string; docVersion: string; effectiveDate: string | null; sourceUrl: string | null; excerpt: string }[]
}

const RATING: Record<string, { text: string; mark: string }> = {
  OK: { text: '문제를 찾지 못했어요', mark: 'ok' }, CAUTION: { text: '주의할 점이 있어요', mark: 'warn' }, RISK: { text: '위험할 수 있어요', mark: 'risk' }, UNDETERMINED: { text: '근거가 부족해 판단하지 못했어요', mark: 'unk' },
}
export const ratingOf = ({ reviewRating }: Pick<Review, 'reviewRating'>) => RATING[reviewRating] ?? { text: '확인 안 됨', mark: 'unk' }

// U-079, U-080. 고치면 새 판이 돼 검토도 다시 받음
export function legalOf(m: Pick<Mail, 'status' | 'priceCutRequested' | 'legalReview'>) {
  const unsent = ['APPROVAL_WAIT', 'LEGAL_REVIEW', 'ACK_WAIT'].includes(m.status)
  const review = m.legalReview
  return {
    shown: !!review || m.priceCutRequested && unsent,
    asking: unsent && m.priceCutRequested && !review,
    elsewhere: m.status === 'LEGAL_REVIEW' && !review, // 다른 화면에서 요청했거나 검토가 멈췄을 수 있음
    again: unsent && m.priceCutRequested && !!review, // 요청하면 서버가 앞 결과와 사유 확인을 지움
    needsAck: m.status === 'ACK_WAIT' && !!review?.requiresRiskAck,
    acked: !!review?.requiresRiskAck && ['APPROVAL_WAIT', 'EXECUTING', 'DONE'].includes(m.status), // 확인한 시각은 응답에 없음
  }
}

const FACTS: Record<string, string> = { ...NAMES, targetAmount: '목표 금액', targetDeliveryDate: '목표 납기일', targetLeadDays: '목표 납기 일수' }
export const factsOf = (facts: Review['facts']) => facts.map(({ name, value }) => ({
  label: FACTS[name] ?? name,
  value: /Amount$|^unitPrice$/.test(name) ? won(value) : /Date$/.test(name) ? day(value) : /Days$/.test(name) ? `${value}일` : name === 'quotedQty' ? Number(value).toLocaleString('ko-KR') : value,
}))

const REFUSED: Record<string, string> = {
  NO_PRICE_CUT_REQUEST: '단가를 낮춰 달라는 내용이 없어서 법률 근거를 검토하지 않아도 돼요.',
  VERSION_MISMATCH: '그사이 메일이 바뀌었어요. 지금 내용을 확인해 주세요.',
}
// 시간 초과는 ApiError가 아니라 code가 문자열이 아님
export const legalRefusedOf = (e: Pick<ApiError, 'message'> & { code: unknown }): Stuck =>
  typeof e.code !== 'string' || unsure({ code: e.code }) ? { text: '검토 요청이 전해졌는지 확인하지 못했어요.', lost: true, recheck: true } : { text: REFUSED[e.code] ?? e.message }
