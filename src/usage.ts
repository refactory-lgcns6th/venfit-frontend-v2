import { whenOf } from './format.ts'

type Limit = { calls?: number | null; tokens?: number | null; costUsd?: string | null }
// U-112. 이 화면에서 쓰는 값. 금액은 달러임
export type Usage = {
  perModel: { modelId: string; callCount: number; inputTokens: number; outputTokens: number; costUsd: string | number | null; limitReachedAt?: string | null }[]
  totalCostUsd: string | number | null
  limits: { perModel?: Partial<Record<string, Limit>>; totalCostUsd?: string | null } | null // 설정을 그대로 보내므로 전부나 일부가 비어 있을 수 있음
  metadataCalls: { purchaseRequestLineId: string; used: number; limit: number | null }[]
  stopped: boolean
  stopReason?: string | null
}

const STOP: Record<string, string> = {
  MODEL_CALL_LIMIT: '모델 호출 수가 한도에 닿아 AI 작업을 멈췄어요.',
  TOKEN_LIMIT: '토큰이 한도에 닿아 AI 작업을 멈췄어요.',
  COST_LIMIT: '모델 비용이 한도에 닿아 AI 작업을 멈췄어요.',
  PR_BUDGET: '이 구매요청의 전체 비용이 한도에 닿아 AI 작업을 멈췄어요.',
  TIME_LIMIT: '작업 시간이 한도에 닿아 AI 작업을 멈췄어요.',
  REPEATED_CALL: '같은 작업이 되풀이돼 AI 작업을 멈췄어요.',
  VALIDATION_FAILED: 'AI가 낸 결과를 검증하지 못해 AI 작업을 멈췄어요.',
  TOOL_NOT_ALLOWED: '허용되지 않은 기능을 쓰려고 해 AI 작업을 멈췄어요.',
  BUYER_HOLD: '담당자가 보류해 AI 작업을 멈췄어요.',
}

const usd = (v: string | number | null) => v == null ? '확인 안 됨' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` // 한 번 쓰는 비용이 1센트보다 작음
const count = (n: number) => n.toLocaleString('ko-KR')
const times = (n: number) => `${count(n)}회`
const withLimit = <T,>(show: (v: T) => string, used: T, limit?: NonNullable<T> | null) => limit == null ? show(used) : `${show(used)} / 한도 ${show(limit)}`

export function usageOf({ perModel, totalCostUsd, limits, metadataCalls, stopped, stopReason }: Usage, lineId: string) {
  const searched = metadataCalls.find((m) => m.purchaseRequestLineId === lineId)
  return {
    stop: stopped ? STOP[stopReason!] ?? 'AI 작업이 멈춰 있어요.' : undefined,
    total: withLimit(usd, totalCostUsd, limits?.totalCostUsd),
    searched: searched && withLimit(times, searched.used, searched.limit),
    models: perModel.map((m) => {
      const limit = limits?.perModel?.[m.modelId]
      return {
        id: m.modelId,
        reached: m.limitReachedAt ? `${whenOf(m.limitReachedAt)}에 한도에 닿음` : undefined,
        calls: withLimit(times, m.callCount, limit?.calls),
        tokens: withLimit(count, m.inputTokens + m.outputTokens, limit?.tokens), // 한도는 입력과 출력을 더한 값에 걸림
        split: `입력 ${count(m.inputTokens)} · 출력 ${count(m.outputTokens)}`,
        cost: withLimit(usd, m.costUsd, limit?.costUsd),
      }
    }),
  }
}
