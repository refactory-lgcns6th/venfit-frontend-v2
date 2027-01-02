import { dayOf, momentOf, whenOf, type Spec as AskedSpec } from './format.ts'

type Verdict = 'MET' | 'UNMET' | 'UNKNOWN'
export type Vendor = {
  evalCandidateId: string
  vendorId: number
  vendorName: string | null
  isExistingSupplier: boolean
  erpTradingStatus: string | null
  rank: number | null
  reason: string | null
  specMatch: 'VERIFIED' | 'PARTIAL' | 'NOT_MATCHED' | 'PENDING' | null
  matchedSpecCount: number | null
  totalSpecCount: number | null
  judgments: { criterionKey: string; isRequired: boolean; verdict: Verdict }[]
}
type Source = { evidenceId: string; sourceUrl?: string | null; locator?: string | null; capturedAt?: string | null; snippet?: string | null; referenceDate?: string | null; checkedAt?: string | null }
export type Evidence = {
  vendorNameAtEvaluation?: string
  bizStatus: string | null
  bizStatusAsOf: string | null
  erpTradingStatus: string | null
  isRefreshing: boolean
  itemMatch: { internalName: string; vendorRaw?: string } | null
  specMatches: { specName: string; requested: AskedSpec | null; vendorValue: { rawValue: string } | null; result: 'MATCH' | 'MISMATCH' | 'UNKNOWN'; reviewRequired: boolean }[]
  judgments: { criterionKey: string; criterionSource: string; verdict: Verdict; reason: string | null; appliesTo?: unknown; validUntil?: string | null; evidences: Source[] }[]
  unknownItems: { criterionKey: string; reason: string; needed?: string }[]
}
export type Run = {
  evalRunId: string
  trigger: string
  criteria: { criterionKey: string; criterionSource: string; isRequired: boolean; text?: string; metaCode?: string | null; isAmbiguous?: boolean }[]
  status: string
  result: 'RECOMMENDED' | 'NONE' | 'LOOKUP_FAILED' | null
  noneReason: string | null
  exclusions: { reason: string; count: number }[]
  hasMore: boolean
  isFallbackModel: boolean
  fallbackAckAt: string | null
  vendors: Vendor[]
  next?: { by: string; stopped: string | false /* 멈춘 이유 */ } // 뒤에 시작한 평가가 있음. 아직 하는 중이거나 마치지 못함
}

const NONE: Record<string, string> = {
  NO_CANDIDATE: '이 품목을 다루는 업체를 찾지 못했어요.',
  ELIGIBILITY_UNMET: '기본 자격을 갖춘 업체가 없어요.',
  REQUIRED_UNKNOWN: '필수 조건을 확인할 수 있는 업체가 없어요.',
  ERP_RESTRICTED: '찾은 업체가 모두 ERP에서 거래 제한 상태예요.',
}
const EXCLUDED: Record<string, string> = {
  ITEM_NOT_HANDLED: '품목·규격 미취급', BIZ_NO_INVALID: '사업자번호 오류', SUSPENDED: '휴업', CLOSED: '폐업', STATUS_UNKNOWN: '영업 상태 미확인',
  ERP_RESTRICTED: 'ERP 거래 제한', ERP_LOOKUP_FAILED: 'ERP 조회 실패', REQUIRED_UNMET: '필수 조건 미충족', REQUIRED_UNKNOWN: '필수 조건 미확인', SPEC_PENDING: '스펙 검증 보류',
}
const SPEC = { VERIFIED: ['모두 일치', 'ok'], PARTIAL: ['일부 일치', 'warn'], NOT_MATCHED: ['불일치', 'risk'], PENDING: ['스펙 검증 보류', 'unk'] } // 글자와 점 색

export const DIG = 'EVIDENCE_REQUEST'
export const RERUN = 'ADDED_CONDITION'
// 담당자가 요청해 새로 평가하는 일
export const WORK: Record<string, { running: string; held: string; halted: string; done: string }> = {
  [DIG]: { running: '확인 안 된 조건을 조사하고 있어요.', held: '보류 중이에요. 재개하면 확인 안 된 조건을 이어서 조사해요.', halted: '확인 안 된 조건을 끝까지 조사하지 못했어요.', done: '조사를 마쳤어요. 바뀐 추천 결과를 확인해 주세요.' },
  [RERUN]: { running: '바꾼 조건으로 다시 추천하고 있어요.', held: '보류 중이에요. 재개하면 바꾼 조건으로 이어서 추천해요.', halted: '바꾼 조건으로 다시 추천하지 못했어요.', done: '바꾼 조건으로 다시 추천했어요. 바뀐 추천 결과를 확인해 주세요.' },
}
const ended = (run: Run) => ['DONE', 'FAILED', 'STOPPED'].includes(run.status)

const normal = (run: Run) => run.status === 'DONE' && run.result !== 'LOOKUP_FAILED' // 정상 완료함
// 한도에 닿은 것과 조회하지 못한 것은 담당자가 할 일이 달라 나눠 알림
const haltedOf = (run: Run) => `${run.status === 'STOPPED' ? '정해진 한도에 닿아 ' : run.result === 'LOOKUP_FAILED' ? '업체를 조회하지 못해 ' : ''}${WORK[run.trigger].halted}`

// 끝났지만 정상 완료하지 못함
export const broken = (run: Run) => ended(run) && !normal(run)

// 새로 평가한 결과를 보고 있음
export const renewed = (run: Run) => run.trigger in WORK && normal(run) && !run.next

// 근거 조사와 재추천은 새 실행이라, 끝나기 전이나 마치지 못했을 때는 앞 추천을 그대로 보여 줌. 응답에 앞 실행이 없으면 보던 것을 씀
export function shownOf(runs: Run[], now?: Run | null): Run | null {
  const latest = runs[0] ?? null
  if (!latest || !(latest.trigger in WORK) || renewed(latest)) return latest
  const before = runs.slice(1).find(normal) ?? (now && normal(now) ? now : undefined)
  if (before) return { ...before, next: { by: latest.trigger, stopped: ended(latest) && haltedOf(latest) } }
  // 정상 완료한 추천이 없으면 등록 때의 조건에서 다시 시작함. 뺄 수 있는 것은 담당자가 추가한 조건뿐이라, 실패한 실행에서 그것만 빼면 등록 때의 조건임
  return broken(latest) ? { ...latest, criteria: latest.criteria.filter((c) => c.criterionSource !== 'BUYER_ADDED') } : latest
}

// 추천이 0곳이어도 조사할 수 있음. 후보가 아예 없으면 조사할 업체가 없음
export const diggable = (run: Run) => run.next?.stopped !== false && (run.status === 'DONE' ? run.result !== 'LOOKUP_FAILED' && run.noneReason !== 'NO_CANDIDATE' : run.trigger === DIG && ended(run))

// 마지막으로 정상 완료한 추천의 조건에 더하고 뺌. 없으면 등록 때의 조건에서 시작함. 조건 문구를 주지 않는 백엔드는 재추천도 받지 못함
export const rerunnable = (run: Run) => run.next?.stopped !== false && ended(run) && run.criteria.some((c) => c.text)

// 앞선 추천과 달라진 조건과 업체. 문구가 없는 조건은 넣은 곳으로 부름. 지금 표의 순서대로 놓고, 지금 없는 업체는 뒤에 둠
export function changesOf(before: Run, now: Run) {
  const only = (a: Run, b: Run) => a.criteria.filter((c) => !b.criteria.some((x) => x.criterionKey === c.criterionKey)).map((c) => ({ ...c, name: c.text || SOURCE[c.criterionSource] || '조건' }))
  const find = (run: Run, id: number) => run.vendors.find((v) => v.vendorId === id)
  const all = [...now.vendors, ...before.vendors.filter((v) => !find(now, v.vendorId))]
  return { added: only(now, before), removed: only(before, now), vendors: all.map(({ vendorId, vendorName }) => ({ vendorId, vendorName, before: find(before, vendorId), now: find(now, vendorId) })) }
}

// 표 위에 보일 안내. wait면 다시 확인하면 달라질 수 있음
export function stateOf(run?: Run, onHold = false): { text: string; wait?: true } | undefined {
  if (!run) return { text: '아직 추천 결과가 없어요.', wait: true }
  if (run.trigger in WORK && run.status !== 'DONE') return ended(run) ? { text: haltedOf(run) } : { text: WORK[run.trigger][onHold ? 'held' : 'running'], wait: true }
  if (run.result === 'LOOKUP_FAILED') return { text: '업체를 조회하지 못했어요. 맞는 업체가 없다는 뜻은 아니에요.', wait: true }
  if (run.status === 'FAILED') return { text: '추천을 마치지 못했어요. 맞는 업체가 없다는 뜻은 아니에요.', wait: true }
  if (run.status === 'STOPPED') return { text: '정해진 한도에 닿아 추천을 끝까지 마치지 못했어요.' }
  if (run.status !== 'DONE') return { text: onHold ? '보류 중이에요. 재개하면 이어서 업체를 찾아요.' : '업체를 찾고 있어요.', wait: true }
  if (run.result === 'NONE') return { text: NONE[run.noneReason ?? ''] ?? '추천할 수 있는 업체가 없어요.' } // 사유가 비면 확인하지 못해 빠진 업체일 수도 있음
  if (!run.vendors.length) return { text: '아직 추천 결과가 없어요.', wait: true }
}

const DELETED: Record<string, string> = { LINE_DELETED: 'ERP에서 이 품목이 삭제돼 끝난 업무예요.', PR_DELETED: 'ERP에서 구매요청이 삭제돼 끝난 업무예요.' }
// U-022. 끝나지 않은 품목에는 두 값이 없음
export type Closed = { closedReason?: string; closedAt?: string }
export const closedOf = ({ closedReason, closedAt }: Closed) =>
  closedReason && `${DELETED[closedReason] ?? '끝난 업무예요.'}${closedAt ? ` 삭제 시각: ${momentOf(closedAt)}` : ''}`

// 추천이 끝난 결과에 나온 업체만 견적요청 대상으로 고를 수 있음
export const choosable = (run: Run) => run.status === 'DONE' && run.result === 'RECOMMENDED'
// 표의 업체에 모두 요청했고 더 찾을 후보도 없음
export const usedUp = (run: Run, asked: { vendorId: number }[]) => !run.hasMore && run.vendors.every((v) => asked.some((x) => x.vendorId === v.vendorId))
export const needsAck = (run: Run) => run.isFallbackModel && !run.fallbackAckAt

const REFUSED: Record<string, string> = {
  RFQ_ALREADY_SENT: '견적요청을 보내는 중이거나 이미 보낸 업체라 바꿀 수 없어요.',
  FALLBACK_ACK_REQUIRED: '대체 모델이 만든 결과예요. 추천 이유를 먼저 확인해 주세요.',
  VENDOR_NOT_ELIGIBLE: '지금 추천 결과에 없는 업체라 고를 수 없어요. 바뀐 결과를 확인해 주세요.',
  LINE_CLOSED: '끝난 업무라 업체를 바꿀 수 없어요.',
}
// 응답을 받지 못하면 저장됐을 수도 있어 다시 누르라고 하지 않음. 시간 초과는 ApiError가 아니라 code가 문자열이 아님
export const refusedOf = ({ code, message }: { code: unknown; message: string }) =>
  typeof code !== 'string' || code === 'NETWORK' || code === 'UNKNOWN' ? '저장됐는지 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.' : REFUSED[code] ?? message

export const excludedOf = (run: Run) => run.vendors.length < 5 && run.exclusions.length
  ? run.exclusions.map((e) => `${EXCLUDED[e.reason] ?? '기타'} ${e.count}곳`).join(' · ')
  : undefined

export const specOf = (v: Vendor) => ({
  text: v.specMatch ? SPEC[v.specMatch][0] : '확인 전',
  tone: v.specMatch ? SPEC[v.specMatch][1] : 'unk',
  sub: v.specMatch && v.specMatch !== 'PENDING' && v.totalSpecCount ? `${v.totalSpecCount}개 중 ${v.matchedSpecCount ?? 0}개` : undefined,
})

export function judgedOf({ judgments }: Vendor) {
  if (!judgments.length) return { text: '판정 없음' }
  const count = (verdict: string) => judgments.filter((j) => j.verdict === verdict).length
  const rest = [['미충족', count('UNMET')], ['미확인', count('UNKNOWN')]].filter(([, n]) => n).map(([name, n]) => `${name} ${n}개`)
  return { text: `${judgments.length}개 중 ${count('MET')}개 충족`, sub: rest.join(' · ') || undefined }
}

export const ERP: Record<string, string> = { TRADABLE: '거래 가능', RESTRICTED: '거래 제한', UNREGISTERED: 'ERP 미등록', LOOKUP_FAILED: '조회 실패' }
export const SPEC_RESULT = { MATCH: ['일치', 'ok'], MISMATCH: ['불일치', 'risk'], UNKNOWN: ['미확인', 'unk'] }
const VERDICT = { MET: ['충족', 'ok'], UNMET: ['미충족', 'risk'], UNKNOWN: ['미확인', 'unk'] }
export const SOURCE: Record<string, string> = { BASE: '기본 조건', CUSTOMER_ITEM: '회사 관리 조건', PR_EXTRA: '이번 요청 조건', BUYER_ADDED: '담당자가 추가한 조건' }
const UNKNOWN: Record<string, string> = {
  NOT_TRIED: '아직 찾아보지 않음', NO_RESULT: '찾아봤지만 자료가 없음', ACCESS_BLOCKED: '자료에 접근할 수 없음', AMBIGUOUS: '자료만으로 판단하기 어려움',
  SEARCH_ERROR: '찾는 중 오류가 남', CONFLICT: '자료끼리 내용이 다름', LIMIT_REACHED: '정해진 탐색 한도에 닿음', GRAPH_UNAVAILABLE: '스펙을 대조하지 못함',
}

const NEEDED = new Map([
  ['company_name', '업체명'], ['business_no', '사업자등록번호'], ['business_status', '영업 상태'], ['headquarters_address', '본사 주소'], ['site_address', '사업장 주소'],
  ['product_spec', '제품 규격'], ['supply_kind', '공급 형태'], ['manufacturing_process', '제조·가공 공정'], ['processable_material', '가공할 수 있는 소재'],
  ['production_equipment_type', '생산설비 종류'], ['production_equipment_spec', '생산설비 사양'], ['inspection_equipment', '검사설비'],
  ['management_certification', '경영시스템 인증'], ['product_certification', '제품 인증'],
  ['revenue', '매출액'], ['operating_profit', '영업이익'], ['total_assets', '자산총계'], ['total_liabilities', '부채총계'], ['total_equity', '자본총계'],
])

// 조건 문구와 필수인지는 표를 만든 U-040에만 있음. 문구가 없으면 조건을 넣은 곳으로 구분함
export function judgmentsOf({ judgments, unknownItems }: Evidence, vendor: Vendor, criteria: Run['criteria']) {
  const known = new Set(judgments.map((j) => j.criterionKey))
  const rest = unknownItems.filter((u) => !known.has(u.criterionKey)).map((u) => ({ criterionKey: u.criterionKey, criterionSource: '', verdict: 'UNKNOWN' as const, reason: null, appliesTo: null, validUntil: null, evidences: [] }))
  return [...judgments, ...rest].map((j) => {
    const unknown = unknownItems.find((u) => u.criterionKey === j.criterionKey)
    return {
      criterionKey: j.criterionKey,
      label: (criteria.find((c) => c.criterionKey === j.criterionKey)?.text || SOURCE[j.criterionSource] || '조건') + (vendor.judgments.some((v) => v.criterionKey === j.criterionKey && v.isRequired) ? ' · 필수' : ''),
      verdict: j.verdict, result: VERDICT[j.verdict][0], tone: VERDICT[j.verdict][1], reason: j.reason, limited: !!j.appliesTo, validUntil: j.validUntil && dayOf(j.validUntil), evidences: j.evidences,
      missing: unknown && [UNKNOWN[unknown.reason] ?? unknown.reason, NEEDED.has(unknown.needed!) && `필요한 자료: ${NEEDED.get(unknown.needed!)}`].filter(Boolean).join(' · '),
    }
  })
}

// 더 조사해 달라고 할 수 있는 조건. 같은 자료를 보는 조건은 하나로 묶고, 영업 상태는 조사 대상이 아님
export function unknownsOf(judgments: ReturnType<typeof judgmentsOf>, criteria: Run['criteria']) {
  const rows = judgments.filter((j) => j.verdict === 'UNKNOWN').map((j) => ({ metaCode: criteria.find((c) => c.criterionKey === j.criterionKey)?.metaCode ?? '', label: j.label, text: j.reason ?? j.missing }))
  const codes = new Set(rows.map((r) => r.metaCode).filter((code) => code && code !== 'business_status'))
  return [...codes].map((metaCode) => ({ metaCode, items: rows.filter((r) => r.metaCode === metaCode) }))
}

function webUrl(text: string) {
  try {
    const url = new URL(text)
    return /^https?:$/.test(url.protocol) ? url : undefined
  } catch {}
}

// 수집한 주소라 웹 주소일 때만 링크로 만듦
export function evidenceOf(e: Source) {
  const url = webUrl(e.sourceUrl ?? '')
  const at = [e.referenceDate && `${dayOf(e.referenceDate)} 기준`, e.capturedAt && `${whenOf(e.capturedAt)} 수집`, e.checkedAt && `${whenOf(e.checkedAt)} 확인`]
  return { href: url?.href, host: url?.host, text: [e.locator, ...at].filter(Boolean).join(' · ') }
}

// 추가 후보를 요청하지 못한 이유. lost면 이미 찾기 시작했을 수도 있어 같은 키로 다시 보냄
export const findingOf = ({ code, message, details }: { code: unknown; message: string; details?: unknown[] }): { text: string; lost?: true; recheck?: true } =>
  typeof code !== 'string' || code === 'NETWORK' || code === 'UNKNOWN' ? { text: '추가 후보 요청이 전해졌는지 확인하지 못했어요.', lost: true, recheck: true }
    : code === 'RECOMMENDATION_IN_PROGRESS' ? { text: '이미 추천 업체를 찾고 있어요. 잠시 뒤 다시 확인해 주세요.', recheck: true }
    : code === 'VALIDATION_FAILED' && (details as { field?: string }[] | undefined)?.some((d) => d.field === 'evalRunId') ? { text: '추가로 추천할 업체가 없어요. 지금까지 추천한 업체와 고른 업체는 그대로예요.' }
    : { text: message }

export const DIG_NOTE = '품목마다 3번까지 조사할 수 있고, 벤핏이 추천하면서 스스로 조사한 횟수도 포함돼요.'
export const DIG_LIMIT = '이 품목은 조사 횟수를 모두 써서 더 조사할 수 없어요. 지금까지 확인한 근거로 판단해 주세요.'
// 조사를 요청하지 못한 이유
export const digRefusedOf = ({ code, message }: { code: unknown; message: string }): { text: string; lost?: true; recheck?: true } =>
  typeof code !== 'string' || code === 'NETWORK' || code === 'UNKNOWN' ? { text: '조사 요청이 전해졌는지 확인하지 못했어요.', lost: true, recheck: true }
    : code === 'RECOMMENDATION_IN_PROGRESS' ? { text: '이미 추천하거나 조사하고 있어요. 잠시 뒤 다시 확인해 주세요.', recheck: true }
    : code === 'BUYER_HOLD' ? { text: '보류 중인 업무라 조사하지 않았어요. 재개한 뒤 다시 요청해 주세요.' }
    : { text: code === 'METADATA_LIMIT_REACHED' ? DIG_LIMIT : message }

// 다시 추천해 달라고 하지 못한 이유
export const rerunRefusedOf = (e: { code: unknown; message: string }) => {
  const why = findingOf(e)
  if (e.code === 'RECOMMENDATION_IN_PROGRESS') return { ...why, text: '앞선 추천이나 조사가 끝나지 않아 다시 추천하지 않았어요. 적어 둔 조건은 남아 있으니 끝난 뒤 다시 요청해 주세요.' }
  return why.lost ? { ...why, text: '다시 추천해 달라는 요청이 전해졌는지 확인하지 못했어요.' } : why
}

export type Conditions = { rows: { text: string; isRequired: boolean }[]; removes: string[] }

// U-044의 본문. 바꾼 것이 없으면 보내지 않음
export function rerunBodyOf({ rows, removes }: Conditions) {
  const conditions = rows.map((r) => ({ ...r, text: r.text.trim() })).filter((r) => r.text)
  return conditions.length || removes.length ? { conditions, removeCriterionKeys: removes } : undefined
}

// 남겨 둔 것 가운데 이미 반영된 조건은 다시 보내지 않게 뺌
export function unsentConditions(saved: string, criteria: Run['criteria']): Conditions {
  const { rows, removes }: Conditions = saved ? JSON.parse(saved) : { rows: [], removes: [] }
  return {
    rows: rows.filter((r) => r.text.trim() && !criteria.some((c) => c.criterionSource === 'BUYER_ADDED' && c.text === r.text.trim() && c.isRequired === r.isRequired)),
    removes: removes.filter((key) => criteria.some((c) => c.criterionKey === key)),
  }
}

export type Trades = { status: string; records: { date: string; itemCode: string | null; itemName: string; qty: string; unitPrice: string | null; leadTimeDays?: number | null; appliedAt: string }[] }

export const NO_TRADE: Record<string, string> = {
  NONE: 'ERP에 거래 실적이 없어요.',
  RESTRICTED: 'ERP에서 거래가 제한된 업체라 거래 실적을 보여 드릴 수 없어요.',
  LOOKUP_FAILED: '업체의 사업자등록번호를 하나로 확인하지 못해 ERP에서 찾지 못했어요. 실적이 없다는 뜻은 아니에요.',
}

// 최근 거래부터. ERP가 주지 않은 단가와 납기는 비었다고 알림
export const tradesOf = ({ records }: Trades) => [...records].sort((a, b) => b.date.localeCompare(a.date)).map((r) => ({
  name: r.itemName === '미확인' ? '품목명 확인 안 됨' : r.itemName, day: dayOf(r.date),
  text: `수량 ${Number(r.qty).toLocaleString('ko-KR')} · 단가 ${r.unitPrice == null ? '확인 안 됨' : `${Number(r.unitPrice).toLocaleString('ko-KR')}원`} · 납기 ${r.leadTimeDays == null ? '확인 안 됨' : `${r.leadTimeDays}일`}`,
  note: [r.itemCode && `품목 코드 ${r.itemCode}`, r.appliedAt !== r.date && `${dayOf(r.appliedAt)} 기준`].filter(Boolean).join(' · '),
}))

type Spec = { name?: string; axis?: string /* 공급 집계는 ERP 원문 그대로라 이름이 다름 */; value: unknown; unit?: string | null }
// U-047. 등록번호를 확인하지 못했으면 registrations가 비고, 게시 품목(BASE)과 입고 품목(TRANSACTION)이 items에 함께 옴
export type VendorInfo = {
  erpVendorCode?: string
  registrations: { businessRegNo: string; bizStatus: string | null; bizStatusAsOf: string | null }[]
  items: { rawName: string | null; specs: Spec[]; supplyKind?: string; collectionOrigin: string; referenceDate?: string; checkedAt?: string }[]
  supplySummaries: { itemName: string; spec: Spec[] }[]
}
const ROLE: Record<string, string> = { manufacturer: '제조사', seller: '판매사', supplier: '공급사', brand: '브랜드' }
const YES: Record<string, string> = { true: '예', false: '아니요' }
const specsOf = (specs: Spec[]) => specs.map((s) => `${s.name ?? s.axis} ${YES[String(s.value)] ?? s.value}${s.unit ?? ''}`).join(' · ')
const monthOf = (date: string) => new Date(date).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long' })

// 입고 실적은 제조나 주생산품의 근거가 아니어서 게시 품목과 다르게 적고, 거래일은 기준 월까지만 보임
export const vendorInfoOf = ({ registrations, items, supplySummaries }: VendorInfo) => ({
  registrations: registrations.map((r) => ({
    no: r.businessRegNo.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3'),
    status: r.bizStatus ? `${r.bizStatus}${r.bizStatusAsOf ? ` · ${whenOf(r.bizStatusAsOf)} 확인` : ''}` : '영업 상태 확인 안 됨',
  })),
  // 우리 회사 입고 품목이 접힌 목록에 묻히지 않게 앞에 둠
  items: items.toSorted((a, b) => Number(b.collectionOrigin === 'TRANSACTION') - Number(a.collectionOrigin === 'TRANSACTION')).map((i) => ({
    name: i.rawName ?? '품목명 확인 안 됨', role: ROLE[i.supplyKind ?? ''], specs: specsOf(i.specs),
    note: i.collectionOrigin === 'TRANSACTION' ? `우리 회사 입고 실적${i.referenceDate ? ` · ${monthOf(i.referenceDate)} 기준` : ''}` : `공개된 판매 정보${i.checkedAt ? ` · ${whenOf(i.checkedAt)} 확인` : ''}`,
  })),
  summaries: supplySummaries.map((s) => ({ name: s.itemName, specs: specsOf(s.spec) })),
})
