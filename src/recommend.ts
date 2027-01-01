type Verdict = 'MET' | 'UNMET' | 'UNKNOWN'
export type Vendor = {
  vendorId: number
  vendorName: string | null
  isExistingSupplier: boolean
  erpTradingStatus: string | null
  rank: number | null
  reason: string | null
  specMatch: 'VERIFIED' | 'PARTIAL' | 'NOT_MATCHED' | 'PENDING' | null
  matchedSpecCount: number | null
  totalSpecCount: number | null
  judgments: { verdict: Verdict }[]
}
export type Run = {
  evalRunId: string
  trigger: string
  status: string
  result: 'RECOMMENDED' | 'NONE' | 'LOOKUP_FAILED' | null
  noneReason: string | null
  exclusions: { reason: string; count: number }[]
  hasMore: boolean
  isFallbackModel: boolean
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

// 담당자가 요청해 새로 평가하는 일
export const WORK: Record<string, { running: string; halted: string }> = {
  EVIDENCE_REQUEST: { running: '확인 안 된 조건을 조사하고 있어요.', halted: '확인 안 된 조건을 끝까지 조사하지 못했어요.' },
  ADDED_CONDITION: { running: '바꾼 조건으로 다시 추천하고 있어요.', halted: '바꾼 조건으로 다시 추천하지 못했어요.' },
}
const ended = (run: Run) => ['DONE', 'FAILED', 'STOPPED'].includes(run.status)

const normal = (run: Run) => run.status === 'DONE' && run.result !== 'LOOKUP_FAILED' // 정상 완료함
// 한도에 닿은 것과 조회하지 못한 것은 담당자가 할 일이 달라 나눠 알림
const haltedOf = (run: Run) => `${run.status === 'STOPPED' ? '정해진 한도에 닿아 ' : run.result === 'LOOKUP_FAILED' ? '업체를 조회하지 못해 ' : ''}${WORK[run.trigger].halted}`

// 근거 조사와 재추천은 새 실행이라, 끝나기 전이나 마치지 못했을 때는 앞 추천을 그대로 보여 줌. 응답에 앞 실행이 없으면 보던 것을 씀
export function shownOf(runs: Run[], now?: Run | null): Run | null {
  const latest = runs[0] ?? null
  if (!latest || !(latest.trigger in WORK) || normal(latest)) return latest
  const before = runs.slice(1).find(normal) ?? (now && normal(now) ? now : undefined)
  return before ? { ...before, next: { by: latest.trigger, stopped: ended(latest) && haltedOf(latest) } } : latest
}

// 표 위에 보일 안내. wait면 다시 확인하면 달라질 수 있음
export function stateOf(run?: Run): { text: string; wait?: true } | undefined {
  if (!run) return { text: '아직 추천 결과가 없어요.', wait: true }
  if (run.trigger in WORK && run.status !== 'DONE') return ended(run) ? { text: haltedOf(run) } : { text: WORK[run.trigger].running, wait: true }
  if (run.result === 'LOOKUP_FAILED') return { text: '업체를 조회하지 못했어요. 맞는 업체가 없다는 뜻은 아니에요.', wait: true }
  if (run.status === 'FAILED') return { text: '추천을 마치지 못했어요. 맞는 업체가 없다는 뜻은 아니에요.', wait: true }
  if (run.status === 'STOPPED') return { text: '정해진 한도에 닿아 추천을 끝까지 마치지 못했어요.' }
  if (run.status !== 'DONE') return { text: '업체를 찾고 있어요.', wait: true }
  if (run.result === 'NONE') return { text: NONE[run.noneReason ?? ''] ?? '추천할 수 있는 업체가 없어요.' } // 사유가 비면 확인하지 못해 빠진 업체일 수도 있음
  if (!run.vendors.length) return { text: '아직 추천 결과가 없어요.', wait: true }
}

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
