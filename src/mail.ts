import type { ApiError } from './api'
import type { Review } from './legal'
import { unsure } from './select.ts'
import { beforeRecord } from './task.ts'

// U-052
export type Mail = {
  draftVersionId: string
  kind: string
  versionNo: number
  payloadHash: string | null // 아직 쓰지 않은 초안에는 없음
  to: string[]
  recipientCheck: string | null
  subject: string
  body: string
  attachments: unknown[]
  status: string
  holdReason: string | null
  needsReapproval: boolean
  changesFromLastApproved: string[] | null
  isFallbackModel: boolean
  fallbackAckAt: string | null
  approvals: { approvalId: string; decision: string; approvedPayloadHash: string }[]
  priceCutRequested: boolean
  legalReview: Review | null
}

// U-117의 발송 이력
export type Send = { executionId: string; requestKey: string; approvalId: string; status: string; externalRef: string | null; startedAt: string }

// U-148에 쓸 값. 담당자가 직접 확인한 발송 결과. of는 어느 발송인지
export type Found = { of: string; sent?: boolean; sentAt: string; messageId: string; closed: boolean; note: string }

// 고치는 중인 값. base는 고치기 시작한 판
export type Edit = { base: string | null; to: string; subject: string; body: string }

export const editOf = (m: Mail): Edit => ({ base: m.payloadHash, to: m.to[0] ?? '', subject: m.subject, body: m.body })

// 응답을 못 받았어도 저장됐는지 앎
export const isSaved = (m: Mail, e: Edit) => m.payloadHash !== e.base && (m.to[0] ?? '') === e.to && m.subject === e.subject && m.body === e.body

// 조회는 읽기 전용 DB에서 와서 이 화면이 이미 아는 것보다 늦을 수 있음. 승인 기록은 쌓이기만 함
// last: 마지막으로 읽은 것. 사유 확인은 다른 화면에서 다시 검토해 없어졌을 수도 있어, 끝까지 없으면 받아들임
export const isBehind = (m: Mail, known: Mail, last = false) => {
  const has = (list: Mail['approvals'], { approvalId }: Mail['approvals'][number]) => list.some((a) => a.approvalId === approvalId)
  return m.versionNo < known.versionNo || m.versionNo === known.versionNo && (
    !!known.fallbackAckAt && !m.fallbackAckAt || !last && m.status === 'ACK_WAIT' && known.status === 'APPROVAL_WAIT' && !!known.legalReview && m.legalReview?.reasonText === known.legalReview.reasonText || known.approvals.some((a) => !has(m.approvals, a))
    || m.status === 'EXECUTING' && known.status !== 'EXECUTING' && m.approvals.every((a) => has(known.approvals, a))) // 결과가 나온 발송이 아직 발송 중으로 옴
}

// 응답을 반영한 메일. 다시 읽을 때까지 보여 줌. 앞 판의 확인과 승인 기록은 새 판에 쓰지 않음
export const withSaved = (m: Mail, { to, subject, body }: Edit, { versionNo, payloadHash }: Pick<Mail, 'versionNo' | 'payloadHash'>): Mail =>
  ({ ...m, versionNo, payloadHash, ...(to && to !== m.to[0] && { to: [to], recipientCheck: null }), subject, body, status: 'APPROVAL_WAIT', needsReapproval: false, fallbackAckAt: null, legalReview: null })
export const withDecision = (m: Mail, status: string, approvalId: string, decision: string): Mail =>
  ({ ...m, status, needsReapproval: false, approvals: [{ approvalId, decision, approvedPayloadHash: m.payloadHash! }, ...m.approvals] })

export const STATUS: Record<string, string> = {
  WRITING: '작성 중', CONDITION_WAIT: '조건 확인 대기', LEGAL_REVIEW: '법률 검토 중', ACK_WAIT: '사유 확인 대기', APPROVAL_WAIT: '승인 대기', HOLD: '보류', EXECUTING: '발송 중', DONE: '발송 완료', CLOSED: '종료', SUPERSEDED: '새 초안으로 바뀜',
}
const FIELD: Record<string, string> = { to: '받는 사람', subject: '제목', body: '본문', attachments: '첨부' }
const RECIPIENT: Record<string, string> = {
  VENDOR_NOT_REGISTERED: 'ERP에 없는 거래처예요. ERP에 거래처와 담당자 이메일을 등록해야 보낼 수 있어요.',
  EMAIL_NOT_MATCHED: 'ERP에 등록된 담당자 이메일과 달라요. 받는 사람을 고치거나 이 주소를 ERP에 등록해야 보낼 수 있어요.',
  CHECK_FAILED: 'ERP에 등록된 주소인지 확인하지 못했어요.',
}

export const notSent = (status: string) => ['FAILED', 'REJECTED', 'NOT_PROCESSED'].includes(status)

// 발송 결과를 알리는 말. 메일의 상태가 status와 달라지면 옛 말임
export type Result = { text: string; error?: true; status: 'DONE' | 'EXECUTING' | 'APPROVAL_WAIT' }
// 끝난 업무에서 나가지 않은 메일은 CLOSED가 되므로, 나가지 않았다는 말은 DONE일 때만 옛 말로 봄
export const outdated = (m: Mail, { status }: Partial<Result>) => !!status && (
  (status === 'EXECUTING') !== (m.status === 'EXECUTING') || (status === 'DONE' ? noticeOf(m).unsent : m.status === 'DONE'))

// U-054의 status. 보내지 못한 것이 확실할 때만 다시 승인하게 함
export const sentOf = (status: string): Result =>
  status === 'SUCCEEDED' ? { text: '승인했어요. 메일을 보냈어요.', status: 'DONE' }
    : notSent(status) ? { text: '메일을 보내지 못했어요.', error: true, status: 'APPROVAL_WAIT' }
      : { text: '승인했지만 메일이 나갔는지 아직 확인하지 못했어요. 확인될 때까지 다시 보내지 않아요.', status: 'EXECUTING' }

// U-058의 status
export const checkedOf = (status: string): Result =>
  status === 'SUCCEEDED' ? { text: '메일이 나간 것을 확인했어요.', status: 'DONE' }
    : notSent(status) ? { text: '메일이 나가지 않은 것을 확인했어요.', error: true, status: 'APPROVAL_WAIT' }
      : { text: '아직 발송 결과를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.', status: 'EXECUTING' }

export const seoulNow = (now = new Date()) => now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16).replace(' ', 'T')
export const earliestOf = ({ startedAt }: Pick<Send, 'startedAt'>) => seoulNow(new Date(Date.parse(startedAt) - 600_000)) // 서버끼리 시계가 다를 수 있어 10분은 봐줌

export const missingOf = (f: Found, { externalRef, startedAt }: Pick<Send, 'externalRef' | 'startedAt'>, now?: Date) =>
  f.sent === undefined ? '메일이 나갔는지 골라 주세요.'
    : f.sent && !f.sentAt ? '보낸 시각을 넣어 주세요.'
      : f.sent && f.sentAt > seoulNow(now) ? '보낸 시각은 지금보다 늦을 수 없어요.'
        : f.sent && f.sentAt < earliestOf({ startedAt }) ? '보낸 시각이 메일을 승인한 시각보다 빨라요. 다시 확인해 주세요.'
          : f.sent && !externalRef && !f.messageId.trim() ? '메일 번호를 넣어 주세요. 번호가 없으면 업체의 회신을 연결할 수 없어요.'
            : !f.sent && !f.closed ? 'ERP에 남은 메일이 없는지 확인해 주세요.'
              : f.note.trim().length < 10 ? '확인한 근거를 10자 이상 써 주세요.' : undefined

// 고른 쪽의 값만 보냄. 시각은 한국 시간으로 넣은 값
export const resolutionOf = (f: Found, { externalRef }: Pick<Send, 'externalRef'>) => ({
  resolution: f.sent ? 'CONFIRMED_SENT' : 'CONFIRMED_NOT_SENT',
  ...(f.sent ? { sentAt: `${f.sentAt}:00+09:00`, ...(!externalRef && { messageId: f.messageId.trim() }) } : { documentClosed: f.closed }),
  evidenceNote: f.note.trim(),
})

// 고른 값과 달라도 ERP에서 확인된 결과가 저장됨
export const resolvedOf = (status: string, sent: boolean, erpLookupStatus: string, closed: boolean): Result => {
  const result = checkedOf(status)
  if (result.status === 'EXECUTING') return result
  if (result.status === 'DONE') return { text: sent ? '메일이 나간 것으로 정했어요.' : 'ERP에서 메일이 나간 것이 확인돼서 나간 것으로 저장했어요.', status: result.status }
  if (sent) return { ...result, text: 'ERP에서 메일이 나가지 않은 것이 확인돼서 나가지 않은 것으로 저장했어요.' }
  if (erpLookupStatus === 'QUEUED') return { ...result, text: `메일이 나가지 않은 것으로 정했지만, ERP에 보내기 전인 메일이 남아 있어요. ${closed ? '나가지 않게 ERP에서 닫아 주세요.' : '두 번 나가지 않게 ERP에서 닫은 뒤에 다시 승인해 주세요.'}` }
  return { text: '메일이 나가지 않은 것으로 정했어요.', status: result.status }
}
export const unresolvedOf = (e: Pick<ApiError, 'code' | 'message'>) => unsure(e) ? '저장됐는지 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.'
  : e.code === 'ALREADY_COMPLETED' ? '이미 결과가 정해진 메일이에요. 지금 표시된 상태를 확인해 주세요.'
    : e.code === 'MAIL_UNAVAILABLE' ? 'ERP에서 발송 결과를 확인하지 못해 저장하지 않았어요. 잠시 뒤 다시 시도해 주세요.' : e.message

const REFUSED: Record<string, string> = {
  VERSION_MISMATCH: '그사이 메일이 바뀌어 보내지 않았어요. 지금 내용을 확인해 주세요.',
  RECIPIENT_NOT_ALLOWED: '보낼 수 없는 주소라 보내지 않았어요. 받는 사람을 확인해 주세요.',
  BUYER_HOLD: '보류 중인 업무라 보내지 않았어요. 재개한 뒤 다시 승인해 주세요.',
  LINE_CLOSED: '끝난 업무라 보내지 않았어요.',
  LEGAL_REVIEW_REQUIRED: '법률 근거를 아직 검토하지 않아 보내지 않았어요.',
  LEGAL_ACK_REQUIRED: '검토 결과의 사유를 아직 확인하지 않아 보내지 않았어요.',
  TARGET_NOT_APPROVED: '협상 목표가 바뀌었거나 협상이 끝나서 보내지 않았어요.',
  SEND_LIMIT_REACHED: '이 업체에 보낼 수 있는 횟수를 모두 써서 보내지 않았어요.',
  ERP_NOT_READY: 'ERP에서 구매요청이 아직 승인되지 않아 메일을 보내지 않았어요. ERP 승인이 끝나면 이 메일을 다시 승인해 주세요.',
}
// 나가지 않은 것이 확실해 다음 승인을 새 요청으로 보내도 됨. 키가 충돌하거나 장애(503)이거나 접수 기록을 보기 전에 막혔으면 앞 요청의 결과를 모르므로 키를 바꾸지 않음
export const renewable = (e: Pick<ApiError, 'code'>) => !unsure(e) && !beforeRecord(e) && e.code !== 'IDEMPOTENCY_CONFLICT' && !/_UNAVAILABLE$/.test(e.code)
// 읽은 이력이 지금 키로 보낸 것이고 나가지 않았음. 다른 키의 이력이면 지금 키의 결과는 아직 모름. 백엔드는 키의 붙임표를 떼고 저장함
export const failedWith = ({ requestKey, status }: Pick<Send, 'requestKey' | 'status'>, key?: string) => notSent(status) && requestKey.replaceAll('-', '') === key?.replaceAll('-', '')
// 읽은 이력이 마지막 승인의 발송임. 이력만 늦으면 앞선 발송이 옴. 승인 기록은 최근 것부터 옴
export const isCurrent = ({ approvals }: Pick<Mail, 'approvals'>, last?: Pick<Send, 'approvalId'>) => !!last && approvals.find((a) => a.decision === 'APPROVED')?.approvalId === last.approvalId
export const isEnded = ({ code, details }: Pick<ApiError, 'code' | 'details'>) => code === 'ERP_NOT_READY' && details.includes('CLOSED')
export const refusedOf = (e: Pick<ApiError, 'code' | 'message' | 'details'>) => unsure(e) ? '승인이 전해졌는지 확인하지 못했어요. 지금 표시된 상태를 확인해 주세요.'
  : isEnded(e) ? 'ERP에서 종결된 구매요청이라 메일을 보내지 않았어요.'
    : e.code === 'VENDOR_NOT_ELIGIBLE' ? `메일을 보내지 않았어요. 사유: ${e.message}` // 거래 중지, 대상 해제 같은 까닭은 서버 문장으로만 구분됨
      : REFUSED[e.code] ?? e.message

export function noticeOf(m: Mail) {
  const unsent = !['EXECUTING', 'DONE', 'CLOSED', 'SUPERSEDED'].includes(m.status)
  const needsAck = unsent && m.isFallbackModel && !m.fallbackAckAt
  const hold = m.kind === 'NOTICE_MAIL' ? null : m.holdReason // 보류한 채 삭제돼도 통지 메일은 보낼 수 있음
  return {
    status: STATUS[m.status] ?? '확인 안 됨',
    unsent,
    waiting: m.status === 'EXECUTING',
    needsAck,
    hold,
    rejected: m.status === 'WRITING' && m.approvals.some((a) => a.decision === 'REJECTED' && a.approvedPayloadHash === m.payloadHash),
    rejectable: ['APPROVAL_WAIT', 'LEGAL_REVIEW', 'ACK_WAIT'].includes(m.status),
    sendable: m.status === 'APPROVAL_WAIT' && !!m.to.length && ['MATCHED', 'NOT_APPLICABLE'].includes(m.recipientCheck ?? '') && !hold && !needsAck && !(m.priceCutRequested && !m.legalReview),
    empty: !m.payloadHash,
    editable: !!m.payloadHash && ['WRITING', 'APPROVAL_WAIT', 'LEGAL_REVIEW', 'ACK_WAIT'].includes(m.status),
    // 보낸 뒤에는 ERP 주소가 바뀌어도 할 일이 없음
    recipient: !unsent ? undefined : !m.to.length && m.recipientCheck !== 'VENDOR_NOT_REGISTERED' ? `${m.recipientCheck === 'CHECK_FAILED' ? 'ERP에 등록된 업체 주소를 확인하지 못했어요.' : '업체 주소가 비어 있어요.'} 받는 사람을 넣어야 보낼 수 있어요.` : RECIPIENT[m.recipientCheck ?? ''],
    uncertain: unsent && m.recipientCheck === 'CHECK_FAILED',
    reapproval: m.needsReapproval ? `승인한 뒤 내용이 바뀌어 다시 승인해야 해요.${m.changesFromLastApproved?.length ? ` 바뀐 곳: ${m.changesFromLastApproved.map((f) => FIELD[f] ?? f).join(', ')}` : ''}` : undefined,
    fallback: !m.isFallbackModel ? undefined : m.fallbackAckAt ? '대체 모델이 쓴 초안이에요. 담당자가 내용을 확인했어요.' : `대체 모델이 쓴 초안이에요.${unsent ? ' 승인하기 전에 내용을 확인해야 해요.' : ''}`,
  }
}
