// 메일의 가짜 응답. 업체의 상태는 server.ts의 견적요청(made)을 읽고 고침
// 메일 제목에 '실패', '지연', '유실', 'ERP 대기', '종결', '충돌'을 쓰면 그 상황을 흉내 냄
// 둘째 업체는 받는 사람을 buyer2@example.com으로 고쳐야 보낼 수 있고, 셋째 업체의 초안은 대체 모델이 씀
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { reasonOf } from './hold.ts'

type Work = { n: number; made: Map<number, string>; conditions: { deliveryPlace?: string; paymentTerms?: string }; replyDeadline: string; nameOf: (id: number) => string; closed: boolean; held: boolean }
type Send = { executionId: string; requestKey: string; approvalId: string; status: string; targetId: string; startedAt: string; externalRef: null }
type Mail = { n: number; vendorId: number; versionNo: number; to: string[]; subject: string; body: string; rejected?: { approvalId: string; versionNo: number }[]; acked?: string; sends: Send[]; clashed?: boolean }

const mails = new Map<string, Mail>() // 초안 번호는 d-품목-업체
const checked = new Set<string>()
const approved = new Map<string, string>() // 승인의 요청 키 → 발송

const start = (mail: Mail, draftId: string, status: string, key = randomUUID() as string) => mail.sends.unshift({ executionId: randomUUID(), requestKey: key.replaceAll('-', ''), approvalId: randomUUID(), status, targetId: `${draftId}-v${mail.versionNo}`, startedAt: new Date().toISOString(), externalRef: null })
// 처음 볼 때 씀
const mailOf = (work: Work, vendorId: number) => {
  const draftId = `d-${work.n}-${vendorId}`
  const old = mails.get(draftId)
  if (old) return old
  const { deliveryPlace, paymentTerms } = work.conditions
  const mail: Mail = {
    n: work.n, vendorId, versionNo: 1, to: [`sales${vendorId}@example.com`], subject: '[견적요청] 글라스 리프트 핀 100개', sends: [],
    body: [`${work.nameOf(vendorId)} 담당자님, 안녕하세요.`, '', '아래 품목의 견적을 요청드립니다.', '', '- 품목: 글라스 리프트 핀', '- 수량: 100 EA', deliveryPlace && `- 납품 장소: ${deliveryPlace}`, paymentTerms && `- 결제 조건: ${paymentTerms}`, `- 회신 기한: ${new Date(work.replyDeadline).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}`, '', '귀사 양식의 PDF 견적서로 회신해 주시면 됩니다.', '', '감사합니다.'].filter((l) => l !== undefined).join('\n'),
  }
  const state = work.made.get(vendorId)
  if (state !== 'DRAFT_APPROVAL_WAIT') start(mail, draftId, state === 'SEND_RESULT_WAIT' ? 'UNKNOWN' : 'SUCCEEDED')
  mails.set(draftId, mail)
  return mail
}
const statusOf = (state: string, mail: Mail) => state === 'ENDED' ? 'CLOSED' : state === 'SEND_RESULT_WAIT' ? 'EXECUTING' : state !== 'DRAFT_APPROVAL_WAIT' ? 'DONE' : mail.rejected?.at(-1)?.versionNo === mail.versionNo ? 'WRITING' : 'APPROVAL_WAIT'
const checkOf = ({ vendorId, to }: Mail) => vendorId === 2 && to[0] !== 'buyer2@example.com' ? 'EMAIL_NOT_MATCHED' : 'MATCHED'

// U-022의 drafts
export const draftOf = (work: Work, vendorId: number) => {
  const mail = mailOf(work, vendorId)
  const status = statusOf(work.made.get(vendorId)!, mail)
  return { draftId: `d-${work.n}-${vendorId}`, kind: 'RFQ_MAIL', status, sentAt: status === 'DONE' ? mail.sends[0].startedAt : null }
}

// 업무 기록(U-023)에 남는 승인과 발송
export const sendsOf = (n: number) => [...mails].filter(([, m]) => m.n === n).flatMap(([draftId, m]) => m.sends.map((s) => ({ ...s, draftId, versionNo: Number(s.targetId.match(/-v(\d+)$/)![1]) })))

type Tools = { json: (code: number, body: unknown) => void; fail: (code: string, message: string, details?: unknown[]) => void; workOf: (n: number) => Work }

// 이 파일이 답할 요청이면 true. 로그인과 역할, CSRF는 부르는 쪽에서 확인함
export async function answerMail(req: IncomingMessage, res: ServerResponse, url: URL, { json, fail, workOf }: Tools) {
  const path = url.pathname.replace('/api/v1', '')
  if (path === '/executions') {
    const targetId = url.searchParams.get('targetId')
    return json(200, { data: [...mails.values()].flatMap((m) => m.sends).filter((s) => s.targetId === targetId).slice(0, 1) }), true
  }
  const send = path.match(/^\/(?:mail-sends\/([^/]+)\/reconcile|mail-approvals\/([^/]+)\/revoke)$/)
  if (send) {
    const body = await readJson(req) as { reason?: string }
    await wait(300)
    const mail = [...mails.values()].find((m) => m.sends.some((s) => s.executionId === send[1] || s.approvalId === send[2]))
    if (!mail) return fail('NOT_FOUND', '발송을 찾을 수 없습니다.'), true
    if (send[2]) return body.reason ? fail('ALREADY_SENT', '이미 발송을 시작한 메일입니다.') : fail('VALIDATION_FAILED', '사유를 입력해 주세요.'), true
    const [last] = mail.sends
    if (last.status === 'UNKNOWN' && !checked.has(last.executionId)) checked.add(last.executionId) // 처음 확인할 때는 아직 모름
    else {
      last.status = 'SUCCEEDED'
      workOf(mail.n).made.set(mail.vendorId, 'REPLY_WAIT')
    }
    return json(200, { data: { status: last.status, result: null, lastCheckedAt: new Date().toISOString() } }), true
  }

  const draft = path.match(/^\/(?:mail-drafts|draft-versions)\/(d-(\d+)-(\d+))(?:-v\d+)?(\/approve|\/reject|\/fallback-review\/acknowledge)?$/)
  if (!draft) return false
  await wait(300)
  const [, draftId, n, id, action] = draft
  const [work, vendorId] = [workOf(Number(n)), Number(id)]
  const state = work.made.get(vendorId)
  if (!state) return fail('NOT_FOUND', '메일 초안을 찾을 수 없습니다.'), true
  const mail = mailOf(work, vendorId)
  const hash = () => `${draftId}-h${mail.versionNo}`
  if (req.method === 'GET') return json(200, { data: {
    draftId, draftVersionId: `${draftId}-v${mail.versionNo}`, kind: 'RFQ_MAIL', rfqVendorId: `rv-${n}-${vendorId}`, versionNo: mail.versionNo, payloadHash: hash(), to: mail.to, recipientCheck: checkOf(mail), subject: mail.subject, body: mail.body, attachments: [], status: statusOf(state, mail),
    holdReason: reasonOf(work.n), needsReapproval: false, changesFromLastApproved: null, priceCutRequested: false, legalReview: null, isFallbackModel: vendorId === 3, fallbackAckAt: mail.acked ?? null,
    approvals: [...mail.sends.map((s) => ({ approvalId: s.approvalId, decision: 'APPROVED', approvedPayloadHash: '' })), ...(mail.rejected ?? []).map((r) => ({ approvalId: r.approvalId, decision: 'REJECTED', approvedPayloadHash: `${draftId}-h${r.versionNo}` }))],
  } }), true
  const body = await readJson(req) as { to?: string[]; subject?: string; body?: string; payloadHash?: string; approvedPayloadHash?: string }
  const key = String(req.headers['idempotency-key'] ?? '')
  const again = mail.sends.find((s) => approved.get(key) === s.executionId)
  if (again) return json(202, { data: again }), true
  if (state !== 'DRAFT_APPROVAL_WAIT') return fail('ALREADY_SENT', '이미 보냈거나 발송 결과를 확인하고 있는 메일입니다.'), true
  if (req.method === 'PATCH') {
    if (body.subject?.includes('충돌') && !mail.clashed) Object.assign(mail, { clashed: true, versionNo: mail.versionNo + 1, body: `${mail.body}\n(다른 창에서 고침)` })
    if (req.headers['if-match'] !== hash()) return fail('VERSION_MISMATCH', '초안이 바뀌었습니다.'), true
    if (body.to?.[0].endsWith('@example.net')) return fail('RECIPIENT_NOT_ALLOWED', '받는 사람을 확인해 주세요.'), true // example.net은 사내 주소로 봄
    Object.assign(mail, body, { versionNo: mail.versionNo + 1, acked: undefined }) // 새 판은 다시 확인해야 함
    return json(200, { data: { draftId, versionNo: mail.versionNo, payloadHash: hash() } }), true
  }
  if (action === '/reject') {
    const approvalId = randomUUID()
    mail.rejected = [...mail.rejected ?? [], { approvalId, versionNo: mail.versionNo }]
    return json(200, { data: { approvalId, decision: 'REJECTED' } }), true
  }
  if ((body.payloadHash ?? body.approvedPayloadHash) !== hash()) return fail('VERSION_MISMATCH', '초안이 바뀌었습니다.'), true
  if (action !== '/approve') {
    mail.acked ??= new Date().toISOString()
    return json(200, { data: { fallbackAckAt: mail.acked } }), true
  }
  if (work.closed) return fail('LINE_CLOSED', '끝난 업무입니다.'), true
  if (work.held) return fail('BUYER_HOLD', '보류 중입니다.'), true
  if (vendorId === 3 && !mail.acked) return fail('FALLBACK_ACK_REQUIRED', '대체 모델이 쓴 메일입니다. 먼저 확인해 주세요.'), true
  if (checkOf(mail) !== 'MATCHED') return fail('RECIPIENT_NOT_ALLOWED', '받는 사람을 확인해 주세요.'), true
  if (mail.subject.includes('ERP 대기')) return fail('ERP_NOT_READY', 'ERP에서 아직 승인되지 않았습니다.'), true
  if (mail.subject.includes('종결')) return fail('ERP_NOT_READY', 'ERP에서 종결된 구매요청입니다.', ['CLOSED']), true
  await wait(700)
  const status = mail.subject.includes('실패') ? 'FAILED' : mail.subject.includes('지연') ? 'UNKNOWN' : 'SUCCEEDED'
  start(mail, draftId, status, key)
  approved.set(key, mail.sends[0].executionId)
  work.made.set(vendorId, { FAILED: 'DRAFT_APPROVAL_WAIT', UNKNOWN: 'SEND_RESULT_WAIT', SUCCEEDED: 'REPLY_WAIT' }[status])
  console.log(`메일 발송 ${draftId} ${status}`)
  if (mail.subject.includes('유실')) return res.destroy(), true
  return json(202, { data: mail.sends[0] }), true
}
