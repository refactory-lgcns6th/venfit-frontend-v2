import { readEvents, type SseEvent } from './sse.ts'

// API 명세 v0.6 공통 규칙: 성공은 { data }, 실패는 { error: { code, message, details, traceId } }

export type Role = 'REQUESTER' | 'BUYER' | 'ADMIN' | 'OPERATOR'
export type Me = { empNo: string; displayName: string; roles: Role[]; erpScopes: string[] }
export type Channel = 'REQUESTER' | 'BUYER'
export type ChatMessage = { chatMessageId: string; turnId: string; role: 'USER' | 'ASSISTANT'; content: string; createdAt: string }
export type Conversation = { conversationId: string; isReadOnly: boolean; readOnlyReason: string | null; resumable: boolean; messages: ChatMessage[]; currentStatus: { purchaseRequestLineId: string }[] }

export class ApiError extends Error {
  code: string
  details: unknown[]
  constructor(code: string, message: string, details: unknown[] = []) {
    super(message)
    this.code = code
    this.details = details
  }
}

export type Gone = { text: string; again?: true } // again이면 다시 조회할 수 있음

// 앞서 불러온 내용도 가려야 하는 조회 실패
export const goneOf = ({ code }: Pick<ApiError, 'code'>, what: string): Gone | undefined =>
  code === 'NOT_FOUND' ? { text: `${what} 볼 수 없어요. 없어졌거나 담당자가 바뀌었을 수 있어요.` } // 대상이 없는 것과 담당이 아닌 것을 구분하지 않는 코드임
    : code === 'FORBIDDEN' ? { text: `${what} 볼 권한이 없어요. 벤핏 관리자에게 권한을 확인해 주세요.` }
      : code === 'NETWORK_NOT_ALLOWED' ? { text: `${what} 보려면 사내망이나 VPN에 연결해야 해요.`, again: true } : undefined

// 어느 화면에서나 뜻이 같은 코드의 문구. 화면마다 따로 정한 문구가 먼저임.
// 사유가 서버 문장에만 있는 VALIDATION_FAILED는 넣지 않음
const TEXT: Record<string, string> = {
  NETWORK_NOT_ALLOWED: '사내망이나 VPN에 연결한 뒤 다시 시도해 주세요.',
  FORBIDDEN: '권한이 없거나 로그인 정보가 맞지 않아 처리하지 못했어요. 화면을 새로 고쳐도 같으면 벤핏 관리자에게 문의해 주세요.',
  ERP_FORBIDDEN: '지금 ERP 계정으로는 할 수 없어요. ERP 담당자에게 권한을 확인해 주세요.',
  NOT_FOUND: '대상을 볼 수 없어요. 없어졌거나 볼 권한이 없을 수 있어요.',
  VERSION_MISMATCH: '그사이 내용이 바뀌었어요. 지금 내용을 확인해 주세요.',
  IDEMPOTENCY_CONFLICT: '앞서 보낸 요청과 내용이 달라 이번 요청은 처리하지 않았어요. 지금 표시된 상태를 확인해 주세요.',
  ALREADY_SENT: '이미 보냈거나 발송 결과를 확인하고 있는 메일이 있어요. 지금 표시된 상태를 확인해 주세요.',
  MISSING_REQUIRED: '등록에 필요한 내용이 빠졌거나 확인되지 않은 품목이 있어요. 품목마다 표시된 내용을 확인해 주세요.',
  EVIDENCE_REQUIRED: '확인한 근거가 부족해요. 더 자세히 써 주세요.',
  REASON_REQUIRED: '사유를 써 주세요.',
  NOT_LATE: '회신 기한 안에 온 견적이에요.',
  ITEM_NOT_FOUND: 'ERP에서 이 품목을 찾지 못했어요. 다른 품목을 고르거나 다시 찾아 달라고 말씀해 주세요.',
  ITEM_AMBIGUOUS: 'ERP에 품목코드가 같은 품목이 여러 건이라 정하지 못했어요. 다른 품목을 고르거나 다시 찾아 달라고 말씀해 주세요.',
  DRAFT_NOT_EDITABLE: '지금은 바꾸거나 등록할 수 없는 초안이에요.',
  USAGE_LIMIT_REACHED: '정해진 사용 한도에 닿아 더 진행하지 못했어요.',
  SCAN_PENDING: '첨부 파일을 아직 검사하고 있어요. 잠시 뒤 다시 받아 주세요.',
  ERP_UNAVAILABLE: 'ERP나 회사 로그인 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  MAIL_UNAVAILABLE: '메일 시스템에서 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.',
  LINE_CLOSED: '끝난 업무라 처리하지 않았어요.',
  POLICY_UNAVAILABLE: '벤핏이 지금 처리할 수 없어요. 잠시 뒤 다시 시도해 주세요.',
  RETENTION_EXPIRED: '보존 기간이 지난 대화예요. 새 대화를 시작해 주세요.',
  SESSION_READ_ONLY: '끝난 대화예요. 새 대화를 시작해 주세요.',
  INVALID_QUERY: '찾는 조건을 확인해 주세요.',
}

type Options = { body?: unknown; idempotencyKey?: string; ifMatch?: number | string; signal?: AbortSignal }

const csrf = () => document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/)?.[1]

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

async function request(method: Method, path: string, accept: string, { body, idempotencyKey, ifMatch, signal }: Options) {
  const headers: Record<string, string> = { Accept: accept }
  const token = method === 'GET' ? undefined : csrf()
  if (token) headers['X-XSRF-TOKEN'] = decodeURIComponent(token)
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (ifMatch !== undefined) headers['If-Match'] = String(ifMatch)
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

  const res = await fetch(`/api/v1${path}`, { method, headers, signal, redirect: accept === '*/*' ? 'manual' : 'follow', body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => {
    signal?.throwIfAborted()
    throw new ApiError('NETWORK', '서버에 연결하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.')
  })
  if (res.ok || res.type === 'opaqueredirect') return res
  // 게이트웨이 오류처럼 명세 형식이 아닌 응답도 있음
  const error = (await res.json().catch(() => null))?.error
  throw new ApiError(error?.code ?? 'UNKNOWN', TEXT[error?.code] ?? error?.message ?? '서버에 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.', error?.details)
}

async function json(method: Method, path: string, options: Options) {
  const res = await request(method, path, 'application/json', options)
  if (res.status === 204) return {}
  const body = await res.json().catch(() => null)
  options.signal?.throwIfAborted()
  if (!body) throw new ApiError('UNKNOWN', '서버에 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.')
  return body
}

export const api = async <T>(method: Method, path: string, options: Options = {}): Promise<T> => (await json(method, path, options)).data

// partial이면 일부를 불러오지 못한 것이라 빈 목록이어도 없음으로 표시하지 않음
export async function apiPage<T>(path: string, options: Options = {}): Promise<{ items: T[]; nextCursor: string | null; partial: boolean }> {
  const { data, meta } = await json('GET', path, options)
  return { items: data, nextCursor: meta?.nextCursor ?? null, partial: meta?.partial ?? false }
}

// 일부만 조회됐는지와 불러오지 못한 곳을 함께 받음
export async function apiPart<T>(path: string, options: Options = {}): Promise<{ data: T; partial: boolean; failed: string[] }> {
  const { data, meta } = await json('GET', path, options)
  return { data, partial: meta?.partial ?? false, failed: meta?.failedSources ?? [] }
}

// U-002. clientMessageId가 같으면 다시 보내도 한 번만 처리됨
export async function* sendMessage(conversationId: string, clientMessageId: string, text: string, signal: AbortSignal, onAccepted: () => void): AsyncGenerator<SseEvent> {
  const path = `/chat/sessions/${encodeURIComponent(conversationId)}/messages`
  const res = await request('POST', path, 'text/event-stream', { body: { clientMessageId, text }, idempotencyKey: clientMessageId, signal })
  onAccepted()
  if (res.body) yield* readEvents(res.body)
}

// 파일 주소를 바로 열면 오류 내용이 새 탭에 그대로 나오므로, 받을 수 있는지 먼저 확인한 뒤 브라우저가 받게 함.
// 저장소 주소로 넘어가는 응답은 CSP에 막혀 fetch로 따라갈 수 없음
export async function download(path: string) {
  const res = await request('GET', path, '*/*', {})
  void res.body?.cancel()
  // 저장소에서 실패해도 보던 화면이 바뀌지 않게 새 탭에서 받음. 누른 지 오래됐거나 잇달아 누르면 브라우저가 막음
  const tab = window.open(`/api/v1${path}`)
  if (!tab) throw new ApiError('BLOCKED', '브라우저가 새 탭을 막아 파일을 받지 못했어요. 내려받기를 한 번 더 눌러 주세요.')
  tab.opener = null
}

export const loginUrl = (returnTo: string) => `/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`

// U-020. 화면이 아는 ERP 번호로 구매요청 ID를 찾음
export async function requestIdOf(prNo: string, signal: AbortSignal) {
  const { items, partial } = await apiPage<{ purchaseRequestId: string; erpPrNo: string }>(`/purchase-requests?${new URLSearchParams({ prNo })}`, { signal })
  const found = items.find((r) => r.erpPrNo === prNo)
  if (!found) throw new ApiError(partial ? 'UNKNOWN' : 'NOT_FOUND', '')
  return found.purchaseRequestId
}
