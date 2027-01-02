import type { ApiError } from './api'
import { arrivalOf, INCLUSION, type CompareRow } from './compare.ts'
import { won } from './quote.ts'

// U-090과 U-092에서 쓰는 값
export type ReviewRow = Pick<CompareRow, 'quoteComparisonRowId' | 'vendorName' | 'inclusion' | 'inclusionReason' | 'finalAmount' | 'expectedArrivalDate' | 'meetsRequestedDate'> & { rfqVendorId: string; rank?: number | null; reason?: string | null }
export type Review = {
  quoteComparisonId: string
  rankingBasis: string
  rankingBasisReason?: string | null
  isFallbackModel: boolean
  fallbackAckAt?: string | null
  earlyDecision?: { reason?: string } | null
  selection?: { rfqVendorId: string; reason: string | null; selectedAt: string } | null
  rows: ReviewRow[]
}

const BASIS: Record<string, string> = {
  BASE: '희망 입고일을 지키는 업체를 먼저 놓고, 최종 금액이 낮은 순서와 납기가 빠른 순서로 정했어요.',
  PRICE_FIRST: '희망 입고일을 지키는 업체를 먼저 놓고, 최근 선정 이력에 맞춰 최종 금액이 낮은 순서로 정했어요.',
  LEAD_TIME_FIRST: '희망 입고일을 지키는 업체를 먼저 놓고, 최근 선정 이력에 맞춰 납기가 빠른 순서로 정했어요.',
}
export const rankingOf = (r: Pick<Review, 'rankingBasis'>) => BASIS[r.rankingBasis]

export function rankedOf(rows: ReviewRow[]) {
  return rows.filter((r) => r.rank != null).sort((a, b) => a.rank! - b.rank!).map((r) => {
    const [arrival, meets] = arrivalOf(r)
    return {
      id: r.quoteComparisonRowId,
      rfqVendorId: r.rfqVendorId,
      rank: `${rows.filter((x) => x.rank === r.rank).length > 1 ? '공동 ' : ''}${r.rank}순위`,
      name: r.vendorName ?? '업체명 없음',
      amount: r.finalAmount ? won(r.finalAmount) : '확인 안 됨',
      arrival: arrival || '확인 안 됨',
      meets,
      reason: r.reason,
    }
  })
}

// 순위를 매기지 않은 업체도 이유와 함께 남김
export const unrankedOf = (rows: ReviewRow[]) => rows.filter((r) => r.rank == null).map((r) =>
  `${r.vendorName ?? '업체명 없음'} (${r.inclusion === 'INCLUDED' ? '필수 조건을 충족하지 못함' : r.inclusionReason ?? INCLUSION[r.inclusion] ?? '확인 필요'})`)

export const refusedOf = ({ code, message }: Pick<ApiError, 'code' | 'message'>) =>
  code === 'NEGOTIATION_NOT_CLOSED' ? '협상이 끝나지 않은 업체가 있어 최종 검토를 할 수 없어요. 협상을 끝낸 뒤 다시 해 주세요.' : message
