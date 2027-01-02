import { missingOf } from './draft.ts'
import { specsOf } from './format.ts'

export type ScopeConsent = {
  turnId: string // 물은 턴. 답을 이 턴에 맞춰 저장함
  includedLines: { rawText: string; itemName: string | null; requestedQty: string | number | null; requestedUom: string | null; specs?: unknown; missingFields?: string[] | null }[]
  excludedServices: string[]
}

export type Answer = 'AGREED' | 'DECLINED'
// 답한 결과. draft는 동의해서 만든 초안. unsure는 저장됐는지 모르는 답이고, 반대 답을 보내 엇갈리지 않게 같은 답만 다시 보냄
export type Answered = { done?: { title: string; note?: string }; draft?: { purchaseRequestId: string; versionNo: number }; unsure?: Answer }

// 모르는 수량이나 단위는 비워 두지 않고 확인이 필요하다고 알림
export function qtyText({ requestedQty: qty, requestedUom: uom }: Pick<ScopeConsent['includedLines'][number], 'requestedQty' | 'requestedUom'>) {
  if (qty == null && !uom) return '수량과 단위 확인 필요'
  if (qty == null) return `수량 확인 필요 (단위 ${uom})`
  const n = Number(qty).toLocaleString('ko-KR')
  return uom ? `${n} ${uom}` : `${n} (단위 확인 필요)`
}

// 동의하면 초안에 그대로 저장되는 규격과 빠진 항목. 두 값이 없는 예전 질문은 빈 목록. 수량과 단위는 qtyText가 알림
export function savedOf({ specs, missingFields }: Pick<ScopeConsent['includedLines'][number], 'specs' | 'missingFields'>) {
  const missing = Array.isArray(missingFields) ? missingFields : [] // 백엔드가 형식을 검사하기 전의 값이라 틀려도 화면이 깨지지 않게 함
  const spec = [specsOf(specs), missing.includes('specs') && '확인 필요'].filter(Boolean).join(' · ')
  const rest = missingOf(missing.filter((f) => !['specs', 'requestedQty', 'requestedUom'].includes(f)))
  return [spec && `규격: ${spec}`, rest && `더 필요한 항목: ${rest}`].filter(Boolean)
}
