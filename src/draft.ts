import type { Conversation } from './api.ts'
import type { ScopeConsent } from './consent.ts'

export type Item = { itemCode: string; standardName: string; spec: string | null; orderUnit: string }
export type ItemChoice = { purchaseRequestLineId: string; result: 'SINGLE' | 'MULTIPLE' | 'NONE' | 'LOOKUP_FAILED' | 'FORBIDDEN'; items: Item[] }
export type DraftLine = {
  purchaseRequestId: string; purchaseRequestLineId: string; lineNo: number; rawText: string; itemName: string | null; specs?: unknown; erpItemCode: string | null; lineStatus: string
  requestedQty?: string | null; requestedUom?: string | null; erpQty?: string | null; erpUom?: string | null; requestedDeliveryDate?: string | null; missingFields?: string[]
  needsReconfirm?: string[]; holdReason?: string | null; conversionEvidence?: { kind: string; toUnit: string; conversionFactor: string } | null
}
export type Draft = { purchaseRequestId: string; versionNo: number; status: string; lines: Omit<DraftLine, 'purchaseRequestId'>[] }

const FIELD: Record<string, string> = { itemName: '품목명', erpItemCode: '품목코드', specs: '규격', requestedQty: '수량', requestedUom: '단위', requestedDeliveryDate: '희망 입고일' }

// 품목명과 규격이 모두 같은 행도 있어 번호를 붙임. 원문의 수량은 고친 수량과 다를 수 있어 품목명을 모를 때만 씀
export const nameOf = (line?: Pick<DraftLine, 'lineNo' | 'rawText' | 'itemName'>) => line && `${line.lineNo}. ${line.itemName || line.rawText}`

// 이름을 모르는 항목은 답변 문장이 묻고 있으므로 영문 필드명을 드러내지 않음
export const missingOf = (fields: string[]) => fields.map((f) => FIELD[f]).filter(Boolean).join(', ')

// 등록이 거절된 품목과 빠진 항목(U-017의 error.details)
export const lackingOf = (draft: Draft, details: unknown[]) => draft.lines.flatMap((l) => {
  const fields = missingOf((details as { field: string; lineId?: string }[]).filter((d) => d.lineId === l.purchaseRequestLineId).map((d) => d.field))
  return fields ? [`${nameOf(l)}: ${fields}`] : []
})

// 값이 없는 항목과 값은 있지만 다시 확인해야 하는 항목. 두 목록은 겹치지 않음
const unsettled = (line: Pick<DraftLine, 'missingFields' | 'needsReconfirm'>) => [...line.missingFields ?? [], ...line.needsReconfirm ?? []]

// 수량 보류 이유(U-014)마다 요청자가 할 일
const HOLD: Record<string, string> = {
  UNIT_UNKNOWN: '요청한 단위가 무엇인지 알 수 없어 등록을 보류했어요. 단위를 다시 말씀해 주세요.',
  PRECISION_UNKNOWN: 'ERP가 소수 수량을 받는지 알 수 없어 등록을 보류했어요. ERP 단위로 딱 떨어지는 수량을 말씀해 주세요.',
  INEXACT_CONVERSION: '요청한 수량이 ERP 단위로 나누어떨어지지 않아 등록을 보류했어요. 주문할 수량을 다시 말씀해 주세요.',
}

// 요청자가 포장당 수량을 적어 풀 수 있는 보류. 요청한 수량이나 단위가 비어 있으면 그것부터 답해야 함
export const packable = (line: Pick<DraftLine, 'lineStatus' | 'holdReason' | 'requestedQty' | 'requestedUom'>) =>
  line.lineStatus === 'QTY_HOLD' && line.holdReason === 'CONVERSION_UNKNOWN' && !!line.requestedQty && !!line.requestedUom

// 고른 뒤 품목행 상태에 따라 요청자가 알아야 할 것
export function resultOf(line: Pick<DraftLine, 'lineStatus' | 'erpQty' | 'erpUom' | 'holdReason' | 'requestedQty' | 'requestedUom'>) {
  if (line.lineStatus === 'ITEM_UNREGISTERED') return 'ERP에 없는 품목이라 구매요청을 아직 등록할 수 없어요. 사내 품목 등록을 마친 뒤 다시 찾아 주세요.'
  if (packable(line)) return `요청한 단위(${line.requestedUom})를 ERP 주문 단위로 바꿀 근거가 없어 등록을 보류했어요. 초안에 포장당 수량을 적어 주세요.`
  if (line.lineStatus === 'QTY_HOLD') return HOLD[line.holdReason ?? ''] ?? '요청한 수량을 ERP 단위로 바꿀 근거가 없어 등록을 보류했어요. 주문할 수량과 단위를 말씀해 주세요.'
  return line.erpQty ? `ERP 등록 수량 ${Number(line.erpQty).toLocaleString('ko-KR')} ${line.erpUom ?? ''}`.trim() : ''
}

export type Spec = { specName: string; unit?: string | null; value?: unknown; minValue?: unknown; maxValue?: unknown; categorical?: unknown }

export function specValueOf({ unit, value, minValue, maxValue, categorical }: Spec) {
  const u = unit ?? ''
  const range = [minValue != null && `${minValue}${u} 이상`, maxValue != null && `${maxValue}${u} 이하`].filter(Boolean).join(' ')
  const one = categorical ?? value
  return range || (one == null ? '값 없음' : `${one}${u}`)
}

// 명세(T-03)의 모양이 아니면 등록될 내용을 숨기지 않게 받은 그대로 보여 줌
export function specsOf(specs: unknown): string {
  if (typeof specs === 'string') return specs
  if (!specs) return ''
  const list = (specs as { specList?: Spec[] }).specList
  if (!Array.isArray(list) || list.some((s) => !s?.specName)) return Object.keys(specs).length ? JSON.stringify(specs) : ''
  return list.map((s) => `${s.specName} ${specValueOf(s)}`).join(' · ')
}

export const amount = (qty?: string | null, uom?: string | null) => qty ? `${Number(qty).toLocaleString('ko-KR')} ${uom ?? ''}`.trim() : ''

// 고른 대로 저장돼 있는지. itemCode가 없으면 미등록. 고른 뒤 내용이 바뀌어 다시 확인해야 하는 품목코드는 저장된 것으로 보지 않음
export const isPicked = (line: Pick<DraftLine, 'lineStatus' | 'erpItemCode' | 'needsReconfirm'>, itemCode?: string) =>
  itemCode ? line.erpItemCode === itemCode && !line.needsReconfirm?.includes('erpItemCode') : line.lineStatus === 'ITEM_UNREGISTERED'

// 카드에 보여 줄 항목. check는 요청자가 더 확인해 줘야 하는 것
export function rowsOf(line: Omit<DraftLine, 'purchaseRequestId'>) {
  const asked = amount(line.requestedQty, line.requestedUom)
  const erp = amount(line.erpQty, line.erpUom)
  const needSpecs = unsettled(line).includes('specs') // 규격은 필요한 품목만 누락으로 봄
  const rows: [string, string, (keyof typeof line)[]][] = [
    ['품목명', line.itemName ?? '', ['itemName']],
    ['품목코드', line.erpItemCode ?? '', ['erpItemCode']],
    ['규격', specsOf(line.specs) || (needSpecs ? '' : '없음'), ['specs']],
    ['수량', asked && erp && erp !== asked ? `요청 ${asked} → ERP 등록 ${erp}` : asked, ['requestedQty', 'requestedUom']],
    ['희망 입고일', line.requestedDeliveryDate ? new Date(line.requestedDeliveryDate).toLocaleDateString('ko-KR', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }) : '', ['requestedDeliveryDate']],
  ]
  return rows.map(([label, value, fields]) => ({ label, value, check: !value || fields.some((f) => (f !== 'specs' && !line[f]) || unsettled(line).includes(f)) }))
}

// 마지막으로 본 버전보다 오래된 초안은 보여 주지 않음
export const upToDate = (draft: Draft | undefined, versionNo: number) => draft && draft.versionNo >= versionNo ? draft : undefined

// 저장 응답(U-011, U-014)을 초안에 합침. U-014는 남은 답을 돌려주지 않아, 방금 정한 품목코드만 여기서 뺌. 품목이 없으면 삭제한 것(U-012). 저장하기 직전 버전이 아니면 다른 품목이 옛 내용일 수 있어 그대로 둠
export function saveLine(draft: Draft, before: number, lineId: string, { versionNo, line }: { versionNo: number; line?: Partial<DraftLine> }): Draft {
  if (draft.versionNo !== before) return draft
  const rest = (fields?: string[]) => fields?.filter((f) => f !== 'erpItemCode')
  return { ...draft, versionNo, lines: draft.lines.flatMap((l) => l.purchaseRequestLineId !== lineId ? l : line ? { ...l, erpQty: null, erpUom: null, holdReason: null, missingFields: rest(l.missingFields), needsReconfirm: rest(l.needsReconfirm), ...line } : []) }
}

export type Edit = { requestedQty: string; requestedUom: string; requestedDeliveryDate: string }
export type DraftEdit = { lineId: string; typed: Partial<Edit> } // 고치고 있는 품목행과 손댄 칸. 나머지 칸은 최신 초안을 따라감

// 고치는 칸에 처음 보여 줄 값
export const editable = (line: Pick<DraftLine, keyof Edit>): Edit => ({ requestedQty: line.requestedQty ? String(Number(line.requestedQty)) : '', requestedUom: line.requestedUom ?? '', requestedDeliveryDate: line.requestedDeliveryDate?.slice(0, 10) ?? '' })

// 명세의 수량 형식인 소수 3자리 문자열로 바꿈. 0이거나 수량으로 읽을 수 없으면 undefined
export function qtyOf(text: string) {
  const [, whole, part = ''] = text.match(/^(\d{1,15}|\d{1,3}(?:,\d{3}){1,4})(?:\.(\d{1,3}))?$/) ?? []
  const n = Number(whole?.replaceAll(',', ''))
  return n || Number(part) ? `${n}.${part.padEnd(3, '0')}` : undefined
}

export type Pack = { quantityPerUnit: string; unit: string } // 요청 단위 하나에 든 수량과 ERP 주문 단위

// 적던 포장당 수량을 찾는 키. 품목이나 요청 단위가 바뀌면 적던 값이 맞지 않음
export const packKey = (line: Pick<DraftLine, 'purchaseRequestLineId' | 'erpItemCode' | 'requestedUom'>) => JSON.stringify([line.purchaseRequestLineId, line.erpItemCode, line.requestedUom])

// 칸에 보여 줄 값. 손대지 않은 단위는 방금 고른 품목의 ERP 주문 단위를 따르고, 새로고침한 뒤에는 알 수 없어 비움
export const packShown = (line: Pick<DraftLine, 'erpItemCode'>, typed?: Partial<Pack>, items?: Item[]): Pack =>
  ({ quantityPerUnit: '', unit: items?.find((i) => i.itemCode === line.erpItemCode)?.orderUnit ?? '', ...typed })

// U-014에 보낼 포장당 수량. 비웠거나 잘못 적은 칸이 있으면 그 이름을 돌려줌
export function packOf({ quantityPerUnit, unit }: Pack): { pack?: Pack; wrong?: keyof Pack } {
  const qty = qtyOf(quantityPerUnit.trim())
  return !qty ? { wrong: 'quantityPerUnit' } : !unit.trim() ? { wrong: 'unit' } : { pack: { quantityPerUnit: qty, unit: unit.trim() } }
}

// 적은 포장당 수량대로 저장돼 있는지
export const isPacked = ({ conversionEvidence: e }: Pick<DraftLine, 'conversionEvidence'>, pack: Pack) =>
  e?.kind === 'REQUESTER_ANSWER' && e.conversionFactor === pack.quantityPerUnit && e.toUnit === pack.unit

// 고치는 칸 중 값이 있고 다시 확인해야 하는 것
export function unsureOf(line: Pick<DraftLine, keyof Edit | 'needsReconfirm'>) {
  const now = editable(line)
  return (Object.keys(now) as (keyof Edit)[]).filter((name) => now[name] && line.needsReconfirm?.includes(name))
}

// 지금 초안과 다른 항목과, 그대로여도 다시 확인해야 하는 항목을 담음. 비웠거나 잘못 적은 항목이 있으면 그 이름을 돌려줌
export function editOf(line: Pick<DraftLine, keyof Edit | 'needsReconfirm'>, typed: Partial<Edit>): { body?: Partial<Edit>; wrong?: keyof Edit } {
  const now = editable(line)
  const unsure = unsureOf(line)
  const body: Partial<Edit> = {}
  for (const [name, text] of Object.entries({ ...now, ...typed }) as [keyof Edit, string][]) {
    const read = (v: string) => name === 'requestedQty' ? qtyOf(v) : v
    const value = text.trim()
    if (!unsure.includes(name) && (value === now[name] || (read(value) && read(value) === read(now[name])))) continue
    if (!read(value)) return { wrong: name }
    body[name] = read(value)
  }
  return { body }
}

// 대화를 다시 불러온 뒤의 줄. 대화에는 초안 번호가 없어, 이 화면에서 본 초안을 마지막 답변에 다시 이음. 답변이 저장되지 않았으면 맨 아래에 따로 보임
export function relink(messages: Conversation['messages'], drafts: string[], consents: ScopeConsent[] = []) {
  const answered = messages.findLast((m) => m.role === 'ASSISTANT')
  const lines = messages.flatMap((m) => {
    const consent = consents.find((c) => c.turnId === m.turnId)
    const line = { id: m.chatMessageId, from: m.role === 'USER' ? 'user' as const : 'venfit' as const, text: m.content, drafts: m === answered ? drafts : undefined, consent: m.role === 'USER' ? undefined : consent }
    const unsaved = m.role === 'USER' && consent && !messages.some((a) => a.role === 'ASSISTANT' && a.turnId === m.turnId) // 물은 답변이 저장되지 않음
    return unsaved ? [line, { id: consent.turnId, from: 'venfit' as const, text: '', drafts: undefined, consent }] : [line]
  })
  return answered || !drafts.length ? lines : [...lines, { id: 'drafts', from: 'venfit' as const, text: '', drafts, consent: undefined }]
}
