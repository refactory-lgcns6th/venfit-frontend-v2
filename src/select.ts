import type { ApiError } from './api'
import { day, won } from './quote.ts'
import { beforeRecord } from './task.ts'

export const unsure = ({ code }: Pick<ApiError, 'code'>) => code === 'NETWORK' || code === 'UNKNOWN' // 서버가 받았는지 모름

// 같은 내용을 다시 보내면 같은 키를 써서 한 번만 처리되게 함
export function keyFor(keys: Map<string, string>, body: string) {
  if (!keys.has(body)) keys.set(body, crypto.randomUUID())
  return keys.get(body)!
}

// U-095
export type Targets = {
  draftId: string
  versionNo: number
  payloadHash: string
  erpCondition: { ready: boolean; reason?: string | null; erpStatus?: string | null }
  targets: { rfqVendorId: string; vendorName: string; finalAmount: string; deliveryDate?: string | null; leadTimeDays?: number | null; validUntil?: string | null }[]
  excluded: { rfqVendorId: string; vendorName: string; reason: string }[]
}

export const EXCLUDED: Record<string, string> = {
  ERP_UNREGISTERED: 'ERP 거래처 등록 필요',
  NO_VALID_QUOTE: '유효한 견적 없음',
  ERP_NOT_READY: 'ERP에서 받을 수 없는 상태',
  SUPPLIER_UNAVAILABLE: 'ERP에서 거래할 수 없는 업체',
  RFQ_NOT_PUBLISHED: 'ERP에 견적요청이 없음',
}
export const excludedOf = (t: Pick<Targets, 'excluded'>) => t.excluded.map((e) => `${e.vendorName} (${EXCLUDED[e.reason] ?? e.reason})`)

export const targetOf = (t: Targets['targets'][number], today: string) => ({
  amount: won(t.finalAmount),
  due: t.deliveryDate ? day(t.deliveryDate) : t.leadTimeDays != null ? `${t.leadTimeDays}일` : '확인 안 됨',
  expired: !!t.validUntil && t.validUntil < today,
})

// ERP에서 견적을 받을 수 없으면 그 이유. 보낼 견적이 없으면 선정만 저장하므로 삭제된 품목만 막음
export function blockedOf({ erpCondition: { ready, reason, erpStatus }, targets }: Pick<Targets, 'erpCondition' | 'targets'>) {
  if (reason === 'DELETED') return 'ERP에서 삭제된 품목이라 진행할 수 없어요.'
  if (ready || !targets.length) return
  if (reason === 'CLOSED') return 'ERP에서 종결된 구매요청이라 견적을 보낼 수 없어요.'
  if (reason === 'NOT_APPROVED') return erpStatus === 'rejected' ? 'ERP에서 반려된 구매요청이라 견적을 보낼 수 없어요.' : 'ERP에서 구매요청이 아직 승인되지 않았어요. 승인된 뒤에 진행할 수 있어요.'
  return 'ERP가 지금 견적을 받을 수 없는 상태예요.'
}

const SENT: Record<string, string> = {
  CLOSED: '업체를 선정했어요. ERP로 보낼 견적이 없어 선정만 저장했어요.',
  DONE: '업체를 선정했고, ERP가 보낸 견적을 모두 접수했어요.',
  PARTIAL: '업체를 선정했어요. ERP에 접수됐는지나 접수된 내용이 맞는지 아직 확인하지 못한 견적이 있어요.',
  CORRECTION_WAIT: '업체를 선정했어요. ERP가 접수하지 않았거나 보낸 내용과 다르게 접수한 견적이 있어 확인이 필요해요.',
  REPLY_REVIEW_WAIT: '업체를 선정했고, ERP가 보낸 견적을 모두 접수했어요. 그사이 업체가 새로 보낸 회신은 확인이 필요해요.',
}
export const selectedOf = (status: string) => SENT[status] ?? '업체를 선정하고 ERP 전송을 승인했어요. ERP가 접수했는지는 아직 확인하지 못했어요.'

// 응답을 못 받은 뒤 선정된 것을 확인했을 때. 보낼 견적이 없었으면 전송을 승인한 것이 아님
export const recoveredOf = (t?: Pick<Targets, 'targets'>) => !t ? '업체가 선정됐어요. ERP 전송 결과는 확인하지 못했어요.' : selectedOf(t.targets.length ? '' : 'CLOSED')

// 견적이 바뀐 것과 전송 묶음이 앞선 최종 검토판으로 만든 것임을 응답으로 구분할 수 없음
export const NOT_SELECTED = '업체를 선정하지 않았어요. 견적이나 최종 검토 결과가 바뀌었거나, ERP로 보낼 목록을 아직 새로 준비하지 못했어요. 순위를 다시 본 뒤 선정해 주세요. 계속되면 잠시 뒤 다시 시도해 주세요.'

const REFUSED: Record<string, string> = {
  BUYER_HOLD: '보류 중인 업무라 선정하지 않았어요. 재개한 뒤 다시 선정해 주세요.',
  VERSION_MISMATCH: '그사이 ERP로 보낼 견적이 바뀌어 선정하지 않았어요. 바뀐 목록을 확인해 주세요.',
  TRANSFER_IN_PROGRESS: '이미 ERP 전송을 시작한 품목이라 다시 보내지 않았어요.',
  ERP_NOT_READY: 'ERP가 지금 견적을 받을 수 없는 상태라 선정하지 않았어요.',
  FALLBACK_ACK_REQUIRED: '대체 모델이 쓴 추천 이유를 먼저 확인해 주세요.',
}
export const unselectedOf = (e: Pick<ApiError, 'code' | 'message'>, selecting = true) => !unsure(e) ? REFUSED[e.code] ?? e.message
  : selecting ? undefined : '저장됐는지 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.' // 선정은 확인될 때까지 UNSURE를 따로 보여 줌

export const UNSURE = '선정됐는지 확인하지 못했어요. 같은 업체와 이유로 다시 누르면 두 번 보내지 않고 결과를 확인해요.'
// 선정을 기다리는 동안 카드를 새로 열거나 다른 대화에 다녀와도 알 수 있게 품목마다 화면 밖에 둠
export const running = new Map<string, Promise<void>>() // 처리하는 중인 선정
export const missed = new Map<string, Pick<ApiError, 'code' | 'message'>>() // 카드가 사라진 뒤에 와서 아직 알리지 못한 오류
export const missedOf = (e: Pick<ApiError, 'code' | 'message'>) => unsure(e) ? '앞서 보낸 선정의 결과를 받지 못했어요. 선정됐는지는 순위를 다시 보고 확인해 주세요.'
  : e.code === 'REVIEW_VERSION_STALE' || e.code === 'NOT_FOUND' ? NOT_SELECTED : unselectedOf(e)

// 이 오류를 받고도 선정됐는지 모르는지. lost는 앞서 보낸 요청의 결과를 모르는 것
export const staysUnsure = (e: Pick<ApiError, 'code'>, lost: boolean) => unsure(e) || lost && (beforeRecord(e) || e.code === 'AUTH_REQUIRED')
