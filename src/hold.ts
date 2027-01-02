import { api, apiPage, ApiError } from './api.ts'
import { unsure } from './select.ts'
import { keepUnsent } from './unsent.ts'

export type HoldTarget = { target: string; scope: 'LINE' | 'PR' }
export type HoldAction = HoldTarget & { type: 'HOLD' | 'RESUME'; at?: number; turnId?: string /* 채팅에서 받은 시각과 답변 */ }
// U-023 중 보류와 재개의 기록. 구매요청 전체의 기록에는 품목 ID가 없음
export type HoldRecord = { kind: string; purchaseRequestLineId?: string; createdAt: string; actorKind: string; actor: string | null; detail?: { reason?: string } }

// 명세(U-002)에 정한 모양만 받음. 다른 안내는 답변 문장으로 충분함
export const isHold = (a: { type?: unknown; target?: unknown; scope?: unknown }): a is HoldAction =>
  (a.type === 'HOLD' || a.type === 'RESUME') && typeof a.target === 'string' && (a.scope === 'LINE' || a.scope === 'PR')

// 카드에 품목명을 보여 줄 수 없어, 한 답변에 품목이 둘 이상이면 품목 버튼을 만들지 않음
export function pressable(holds: HoldAction[]) {
  const lines = new Set(holds.filter((h) => h.scope === 'LINE').map((h) => h.target))
  return lines.size > 1 ? holds.filter((h) => h.scope === 'PR') : holds
}

// U-121~U-124
export const pathOf = ({ target, scope }: HoldTarget, type: HoldAction['type']) =>
  `/${scope === 'LINE' ? 'purchase-request-lines' : 'purchase-requests'}/${encodeURIComponent(target)}/${type === 'HOLD' ? 'hold' : 'resume'}`

export const nameOf = (scope: HoldAction['scope']) => scope === 'LINE' ? '이 품목' : '구매요청 전체'
export const doneOf = ({ type, scope }: HoldAction, reapprovals = 0) =>
  `${nameOf(scope)}${scope === 'LINE' ? '을' : '를'} ${verbOf(type)}했어요.${reapprovals ? ` 그사이 내용이 바뀐 ${reapprovals}건은 다시 승인해야 진행돼요.` : ''}`

// 누른 일마다 하나. 패널이나 대화를 떠나도 진행과 결과를 잃지 않게 화면 밖에 둠
export type HoldJob = {
  state: 'saving' | 'unsure' | 'failed' | 'done' // unsure: 서버가 받았는지 모름
  at: number // 누른 때
  endedAt?: number
  reason: string
  key: string // 결과를 모르면 같은 사유와 키로 다시 보내 한 번만 처리되게 함
  text?: string
  record?: HoldRecord
  late?: true // 앞서 보낸 일의 결과를 뒤늦게 확인함. 그 뒤에 다른 곳에서 반대로 바꿨을 수 있음
  shown?: true // 패널에 결과가 보였음
  seen?: true // 패널을 다시 열면 보이지 않음
}
const jobs = new Map<string, HoldJob>() // API 경로마다
const watchers = new Set<() => void>()
let changes = 0
let ended = 0
let tabs: BroadcastChannel | undefined // 보류나 재개의 결과를 다른 탭에 알림. 보는 화면이 있는 동안만 엶
const put = (path: string, job: HoldJob) => {
  jobs.set(path, job.state === 'saving' ? job : { ...job, endedAt: Date.now() })
  changes++
  if (job.state !== 'saving') {
    ended++
    tabs?.postMessage('')
  }
  for (const f of watchers) f()
}
export function watchHolds(f: () => void) {
  watchers.add(f)
  if (!tabs) {
    tabs = new BroadcastChannel('venfit-holds')
    tabs.onmessage = () => { // 누가 무엇을 바꿨는지는 화면이 다시 읽어서 앎
      ended++
      for (const f of watchers) f()
    }
  }
  return () => {
    watchers.delete(f)
    if (watchers.size) return
    tabs?.close()
    tabs = undefined
  }
}
export const holdChanges = () => changes
export const holdsEnded = () => ended // 결과가 나올 때마다 늘어남. 화면을 다시 읽음

export const jobOf = (action: HoldAction) => jobs.get(pathOf(action, action.type))
const both = (s: HoldTarget) => (['HOLD', 'RESUME'] as const).map((type) => jobOf({ ...s, type }))
// 채팅 카드에 보일 일. 부탁하기 전에 끝난 일은 그 카드의 결과가 아님. 같은 일의 새 카드(newer)가 나오면 끝나지 않은 일은 새 카드에만 보임
export function jobFor(action: HoldAction, newer?: HoldAction): HoldJob | undefined {
  const job = jobOf(action)
  if (!job || (job.state !== 'saving' && job.state !== 'unsure' && job.endedAt! < action.at!)) return
  const next = newer && (resumeOf(newer, jobFor(newer)) ?? newer) // 새 카드에서 보류했으면 그 카드에는 재개가 보임
  return next?.type === action.type && job.state !== 'done' ? undefined : job
}
// 채팅 카드에서 보류한 뒤 이어서 누를 재개. 뒤늦게 확인한 보류는 그 뒤에 재개했을 수 있어 뺌
export const resumeOf = (action: HoldAction, job?: HoldJob): HoldAction | undefined =>
  action.type === 'HOLD' && job?.record && !job.late ? { ...action, type: 'RESUME', at: job.at } : undefined
export const busy = (s: HoldTarget) => both(s).some((j) => j?.state === 'saving')
// 패널에 보일 마지막 일
export const lastJob = (s: HoldTarget) => both(s).filter((j) => !!j && !j.seen).sort((a, b) => b!.at - a!.at)[0]
// 이 탭에서 처리한 마지막 기록. 늦은 조회가 처리하기 전으로 되돌리지 않게 함
export const ownRecord = (s: HoldTarget) => both(s).flatMap((j) => j?.record ?? []).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
export const hideShown = () => { for (const j of jobs.values()) if (j.shown) j.seen = true }

const verbOf = (type: HoldAction['type']) => type === 'HOLD' ? '보류' : '재개'

export async function applyHold(empNo: string, action: HoldAction, typed: string, onSignedOut: () => void) {
  if (busy(action)) return
  const { type, target, scope } = action
  const path = pathOf(action, type)
  const before = jobs.get(path)
  const lost = before?.state === 'unsure'
  const job = { at: Date.now(), reason: lost ? before.reason : typed.trim(), key: lost ? before.key : crypto.randomUUID() }
  put(path, { ...job, state: 'saving' })
  const forget = () => { for (const t of ['HOLD', 'RESUME'] as const) keepUnsent(empNo, pathOf(action, t), '') }
  try {
    const { createdAt, reapprovalDraftIds } = await api<{ createdAt: string; reapprovalDraftIds?: string[] }>('POST', path, { body: { reason: job.reason }, idempotencyKey: job.key })
    forget()
    // 반대로 바뀌었으니 결과를 모르던 반대쪽 일은 끝남. 남겨 두면 다음에 누를 때 옛 요청을 다시 보내 지난 결과를 받음
    const other = pathOf(action, type === 'HOLD' ? 'RESUME' : 'HOLD')
    if (!lost && jobs.get(other)?.state === 'unsure') jobs.delete(other) // 다시 보낸 일은 반대쪽보다 앞선 것일 수 있어 남겨 둠
    put(path, { ...job, state: 'done', text: doneOf(action, reapprovalDraftIds?.length), ...(lost && { late: true as const }), record: { kind: type, purchaseRequestLineId: scope === 'LINE' ? target : undefined, createdAt, actorKind: 'USER', actor: empNo, detail: { reason: job.reason } } })
  } catch (e) {
    const { code, message } = e as ApiError
    // 두 오류는 같은 키로 처리한 적이 없을 때만 옴. NOT_RESUMABLE의 두 경우는 서버 문장으로만 구분됨
    const refused = code === 'LINE_CLOSED' ? message : code === 'NOT_RESUMABLE' && '재개하지 않았어요. 이미 재개했거나 끝난 업무예요.'
    if (refused) {
      forget()
      return put(path, { ...job, state: 'done', text: refused })
    }
    const unknown = `${verbOf(type)}했는지 확인하지 못했어요. 다시 눌러도 한 번만 처리돼요.`
    put(path, lost || unsure(e as ApiError) ? { ...job, state: 'unsure', text: unsure(e as ApiError) ? unknown : `${unknown} ${message}` } : { ...job, state: 'failed', text: message })
    if (code === 'AUTH_REQUIRED') onSignedOut()
  }
}

// 결과를 모르던 일이 지금 상태와 맞으면 끝냄. 반대면 처리되지 않은 것인지 그 뒤에 바뀐 것인지 몰라, 같은 키로 다시 눌러 확인하게 둠
export function settleHold(empNo: string, s: HoldTarget, held: boolean, records: HoldRecord[]) {
  const action: HoldAction = { ...s, type: held ? 'HOLD' : 'RESUME' }
  const job = jobOf(action)
  if (job?.state !== 'unsure') return
  const path = pathOf(action, action.type)
  const record = records.filter((r) => r.kind === action.type && r.purchaseRequestLineId === (s.scope === 'LINE' ? s.target : undefined)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
  keepUnsent(empNo, path, '')
  put(path, { ...job, state: 'done', record, text: `${doneOf(action)}${held ? '' : ` 다시 승인할 건이 있는지는 ${s.scope === 'PR' ? '품목마다 ' : ''}카드에서 확인해 주세요.`}` })
}

// U-022는 둘 중 하나만 보류돼도 onHold라, 어느 쪽인지 기록에서 가림
export async function readHolds(requestId: string, lineId: string, signal: AbortSignal) {
  const read = async (kind: HoldAction['type']) => {
    const all: HoldRecord[] = []
    let cursor: string | null = null
    do {
      const query: string = new URLSearchParams({ purchaseRequestLineId: lineId, kind, ...(cursor && { cursor }) }).toString()
      const page = await apiPage<HoldRecord>(`/purchase-requests/${encodeURIComponent(requestId)}/audit-trail?${query}`, { signal })
      if (page.partial) throw new ApiError('UNKNOWN', '')
      all.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    return all
  }
  return (await Promise.all([read('HOLD'), read('RESUME')])).flat()
}

// 지금 걸려 있는 보류. lineId가 없으면 구매요청 전체
export function heldBy(records: HoldRecord[], lineId?: string, own?: HoldRecord) {
  const last = [...records.filter((r) => r.purchaseRequestLineId === lineId), ...own ? [own] : []].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
  return last?.kind === 'HOLD' ? last : undefined
}
