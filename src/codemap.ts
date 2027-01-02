import type { ApiError } from './api'
import { unsure } from './select.ts'

// U-132
export type Mapping = {
  tenantCodeMapId: string
  mapKind: string
  sourceKey: string
  sourceText: string | null
  candidates: { vendorId: number | null; termId: string | null; name: string; rawText: string | null; context: Record<string, unknown> | null }[]
}

// 같은 이름의 후보를 가릴 수 있게 품목은 원문과 문맥을, 업체는 벤핏 번호를 함께 보임
export function mappingOf(m: Mapping) {
  const vendor = m.mapKind === 'ERP_VENDOR_CODE'
  const options = m.candidates.flatMap((c) => {
    const key = vendor ? c.vendorId : c.termId
    const context = [c.rawText !== c.name && c.rawText, ...Object.values(c.context ?? {})].filter((v) => v && (typeof v === 'string' || typeof v === 'number')).join(' · ')
    return key == null ? [] : [{ key: String(key), name: c.name, note: vendor ? `벤핏 업체 번호 ${key}` : context, body: vendor ? { vendorId: c.vendorId } : { termId: c.termId } }]
  })
  const alike = (o: (typeof options)[number]) => options.some((x) => x !== o && x.name === o.name && x.note === o.note) // 출처만 다른 표현
  return {
    vendor,
    title: `${m.sourceText || '이름 없음'} (${m.sourceKey})`,
    options: options.map((o) => alike(o) ? { ...o, note: [o.note, `벤핏 용어 번호 ${o.key}`].filter(Boolean).join(' · ') } : o),
  }
}

export const mappingRefusedOf = (e: Pick<ApiError, 'code' | 'message'>) =>
  unsure(e) ? '확정됐는지 확인하지 못했어요. 목록에 그대로 있으면 다시 확정해 주세요.'
    : e.code === 'NOT_FOUND' ? '볼 수 없게 된 항목이라 확정하지 않았어요.' : e.message
