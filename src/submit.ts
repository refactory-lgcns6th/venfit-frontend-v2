import { api, type ApiError } from './api.ts'
import type { Draft } from './draft.ts'

type At = { status: string; versionNo: number }
export const FINAL = ['REGISTERED', 'CANCELLED', 'DELETED']
export const EDITABLE = ['DRAFTING', 'ANSWER_WAIT', 'CONFIRM_WAIT', 'CORRECTION_WAIT'] // 등록 전이라 고치거나 취소할 수 있음
export const WAITING = ['SUBMITTING', 'RESULT_WAIT']

// 등록을 누른 뒤의 상태(seen)는 초안을 다시 읽기 전에 먼저 알게 됨. 끝난 상태가 아니면 같은 버전에만 맞음
export const statusNow = (draft?: At, seen?: At) => {
  if (draft && FINAL.includes(draft.status)) return draft.status
  if (draft && WAITING.includes(draft.status) && seen?.status === 'CORRECTION_WAIT') return draft.status // 거절된 뒤 다른 창에서 다시 등록함
  return seen && (FINAL.includes(seen.status) || seen.versionNo === draft?.versionNo) ? seen.status : draft?.status
}

export type Submission = { status: string; erpPrNo?: string | null; rejectReason?: string | null; rejectedLines?: { purchaseRequestLineId: string; reason: string }[]; lastCheckedAt?: string | null }

const pathOf = (purchaseRequestId: string) => `/purchase-requests/${encodeURIComponent(purchaseRequestId)}`

// U-018. 등록한 적이 없으면 undefined, 확인하지 못했으면 RESULT_WAIT
export async function submissionOf(purchaseRequestId: string, every = 2000): Promise<Submission | undefined> {
  try {
    for (let left = 5; ; left--) {
      const now = await api<Submission>('GET', `${pathOf(purchaseRequestId)}/submission`)
      if (now.status !== 'SUBMITTING' || !left) return now
      await new Promise((r) => setTimeout(r, every))
    }
  } catch (e) {
    const { code } = e as ApiError
    if (code === 'AUTH_REQUIRED') throw e
    return code === 'NOT_FOUND' ? undefined : { status: 'RESULT_WAIT' }
  }
}

// U-017. 오류가 나도 이미 등록됐을 수 있어 다시 보내지 않고 결과를 확인함
export async function submitDraft(purchaseRequestId: string, confirmedVersionNo: number, idempotencyKey: string, every?: number): Promise<{ failed?: ApiError; now?: Submission }> {
  let failed: ApiError | undefined
  await api('POST', `${pathOf(purchaseRequestId)}/submit`, { body: { confirmedVersionNo }, idempotencyKey }).catch((e: ApiError) => { failed = e })
  if (failed?.code === 'AUTH_REQUIRED') throw failed
  const now = await submissionOf(purchaseRequestId, every)
  // 권한이 없으면 등록 기록을 만들기 전에 거절되기도 함. 다시 보내지 않게 거절로 봄
  if (failed?.code === 'ERP_FORBIDDEN' && (!now || now.status === 'CORRECTION_WAIT')) return { failed, now: { status: 'CORRECTION_WAIT', rejectReason: '지금 ERP 계정에는 등록 권한이 없어요.' } }
  return { failed, now }
}

// 다른 창에서 고치거나 등록한 내용까지 조회됐는지. 읽기 DB가 늦으면 화면의 옛 초안과 같은 것이 옴
export const caughtUp = (next: Draft, shown: Draft, now?: Submission) =>
  now?.status === 'REGISTERED' ? next.status === 'REGISTERED' || next.status === 'DELETED'
    : next.versionNo > shown.versionNo || next.status !== shown.status || (!!now && next.status !== 'CONFIRM_WAIT')

// 고칠 수 없다는 답을 받은 뒤 기다릴 것. 정정 대기는 ERP 처리 결과가 불명확하면 상태가 그대로여도 거절됨
export const closedFrom = (shown: Draft) => shown.status === 'CORRECTION_WAIT' ? undefined : (next: Draft) => caughtUp(next, shown)

// 품목을 찾을 수 없다는 답을 받은 뒤 기다릴 것. 세 번 읽어도 그대로면 더 바뀔 것이 없다고 보고 받아들임
export const missingFrom = (shown: Draft, left = 3) => (next: Draft) => caughtUp(next, shown) || --left <= 0

export type Result = Submission & { versionNo: number; failed?: ApiError; cancelling?: boolean }
// 등록하거나 취소한 결과와, 그러면서 확인한 구매요청 상태와 그때의 초안 버전
export type Outcome = { result?: Result; seen?: At }

export const ENDED: Record<string, string> = { CANCELLED: '취소한 구매요청이에요.', DELETED: 'ERP에서 삭제된 구매요청이에요.' }

// 백엔드가 같은 내용으로는 받지 않는 경우 할 일
export const FIX: Record<string, string> = { VERSION_MISMATCH: '고칠 내용을 말씀해 주시면 초안을 다시 만들어 드릴게요.', ERP_FORBIDDEN: 'ERP 담당자에게 구매요청 등록 권한을 확인해 주세요. 권한을 받은 뒤 다시 말씀해 주세요.' }

// 지금 초안에 무엇을 보여 줄지. pressed는 요청자가 버튼을 누를 때 보고 있던 버전
export function standingOf(draft: Draft, outdated: boolean, result?: Result, pressed?: number) {
  const state = statusNow(draft, result)!
  // 초안을 고치거나 다른 창에서 상태가 바뀌면 앞선 결과는 버림
  const known = result?.status === state && (result.versionNo === draft.versionNo || FINAL.includes(state)) ? result : undefined
  const refused = state === 'CORRECTION_WAIT'
  const waiting = WAITING.includes(state)
  const unknown = ![...EDITABLE, ...WAITING, ...FINAL].includes(state)
  const fix = known?.failed && FIX[known.failed.code]
  const canSubmit = !outdated && (state === 'CONFIRM_WAIT' || (refused && !fix))
  const open = !outdated && EDITABLE.includes(state)
  // 누른 뒤 내용이 바뀌었으면, 확인하지 않은 내용이 등록되지 않게 알림
  return { known, state, refused, waiting, unknown, fix, open, canSubmit, changed: canSubmit && pressed !== undefined && pressed !== draft.versionNo }
}

// U-016. 취소됐다는 응답이 없으면 그사이 취소되거나 등록됐는지 확인함
export async function cancelDraft(purchaseRequestId: string, every?: number): Promise<{ failed?: ApiError; now?: Submission }> {
  let failed: ApiError | undefined
  const done = await api<Submission>('POST', `${pathOf(purchaseRequestId)}/cancel`, { body: {} }).catch((e: ApiError) => { failed = e })
  if (failed?.code === 'AUTH_REQUIRED') throw failed
  if (done?.status === 'CANCELLED') return { now: done }
  const now = await submissionOf(purchaseRequestId, every) ?? { status: 'RESULT_WAIT' }
  // 취소도 등록도 확인되지 않았으면 처음 오류를 알림
  return failed && failed.code !== 'ALREADY_REGISTERED' && now.status !== 'CANCELLED' && now.status !== 'REGISTERED' ? { failed } : { failed, now }
}
