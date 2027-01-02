import type { ApiError } from './api'
import { NAMES, shown } from './quote.ts'
import { unsure } from './select.ts'

// U-065
export type AfterQuote = {
  quoteId: string
  vendorName: string
  receivedAt: string
  prevQuoteId: string | null
  changes: { name: string; previousValue: string | number | null; value: string | number | null }[]
  rehandoffDecision?: string | null
}

export function changesOf({ prevQuoteId, changes }: Pick<AfterQuote, 'prevQuoteId' | 'changes'>) {
  if (!prevQuoteId) return ['이 업체에서 처음 받은 견적이에요.']
  if (!changes.length) return ['앞선 견적과 달라진 값이 없거나 아직 확인되지 않았어요. 회신에서 견적 내용을 확인해 주세요.']
  const say = (name: string, v: string | number | null) => v == null || v === '' ? '없음' : shown(name, String(v), null)
  return changes.map((c) => `${NAMES[c.name] ?? c.name}: ${say(c.name, c.previousValue)} → ${say(c.name, c.value)}`)
}

export const afterOf = ({ rehandoffDecision }: Pick<AfterQuote, 'rehandoffDecision'>) => rehandoffDecision === 'KEEP' ? '보내지 않기로 한 견적이에요.' : '아직 ERP에 보내지 않은 견적이에요.'

const REFUSED: Record<string, string> = {
  NOT_POST_HANDOFF: '이미 ERP에 보냈거나 더 새로운 견적이 있어 저장하지 않았어요. 지금 표시된 결과를 확인해 주세요.',
  TRANSFER_IN_PROGRESS: '끝나지 않은 전송이 있어 저장하지 않았어요. 진행 중인 전송을 먼저 확인해 주세요.',
  NO_VALID_QUOTE: '금액과 납기가 확인된 최신 견적이 아니라 저장하지 않았어요. 회신에서 견적 내용을 먼저 확인해 주세요.',
  VENDOR_NOT_REGISTERED: 'ERP 거래처로 등록된 것을 확인하지 못해 저장하지 않았어요. 이미 등록했으면 첫 화면의 "확인할 ERP 대응"에 이 업체가 있는지 봐 주세요.',
  ERP_NOT_READY: 'ERP가 지금 이 견적을 받을 수 없는 상태라 저장하지 않았어요.',
  ERP_UNAVAILABLE: 'ERP에 연결하지 못해 저장하지 않았어요. 잠시 뒤 다시 시도해 주세요.',
  LINE_CLOSED: '끝난 업무라 저장하지 않았어요.',
}
export const undecidedOf = (e: Pick<ApiError, 'code' | 'message'>) => unsure(e)
  ? '저장됐는지 확인하지 못했어요. 지금 표시된 결과를 확인해 주세요. 같은 이유로 다시 정해도 목록이 두 개 생기지 않아요.' : REFUSED[e.code] ?? e.message
