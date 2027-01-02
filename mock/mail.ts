// 메일의 가짜 응답. 업체의 상태는 server.ts의 견적요청(made)을 읽고 고침
// 메일 제목에 '실패', '지연', '유실', 'ERP 대기', '종결', '충돌', '목표 변경'을 쓰면 그 상황을 흉내 냄
// 재문의(U-074)에서 최소 주문을 물으면 초안을 끝까지 쓰지 못하고, 결제 조건을 물으면 횟수를 다 쓴 것으로 보고, 견적번호를 물으면 처음 접수할 때 응답이 없음
// 결과를 직접 정할 때(U-148) 근거에 '장애', '나감', '남음', '유실'을 쓰면 ERP 조회 실패, 나간 것이 확인됨, 보내기 전인 메일이 남음, 저장한 뒤 응답이 없음을 흉내 냄
// 협상 메일은 단가를 낮춰 달라는 메일로 봄. 제목에 '금액 제외'를 쓰면 아님. 법률 검토(U-079)는 위험으로 나오고 제목에 '문제 없음', '주의', '근거 부족'을 쓰면 그 결과가, '검토 멈춤'이면 처음에는 끝까지 검토하지 못함
// 통지(U-125)의 사유에 '중단', '유실', '거절'을 쓰면 끝까지 쓰지 못함, 접수한 뒤 응답이 없음, 접수하지 않음을 흉내 냄
// 둘째 업체는 받는 사람을 buyer2@example.com으로 고쳐야 보낼 수 있고, 셋째 업체의 초안은 대체 모델이 씀
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { reasonOf } from './hold.ts'

export type Work = { n: number; made: Map<number, string>; conditions: { deliveryPlace?: string; paymentTerms?: string }; replyDeadline: string; nameOf: (id: number) => string; closed: boolean; held: boolean; now: number }
type Send = { executionId: string; requestKey: string; approvalId: string; status: string; targetId: string; startedAt: string; externalRef: null }
type Mail = { n: number; vendorId: number; versionNo: number; to: string[]; subject: string; body: string; rejected?: { approvalId: string; versionNo: number }[]; acked?: string; sends: Send[]; clashed?: boolean; kind?: 'RFQ_MAIL' | 'NEGOTIATION_MAIL' | 'NOTICE_MAIL'; ask?: string /* 재문의, 협상, 통지 메일과 대상에서 뺀 견적요청 메일의 상태. 그 밖의 견적요청 메일은 업체의 상태를 따름 */ }

const mails = new Map<string, Mail>() // 초안 번호는 d-품목-업체. 재문의는 뒤에 -a와 차례를, 협상은 -n과, 통지는 -t와, 뺐다가 다시 고른 업체의 견적요청은 -r과 차례를 붙임
const checked = new Set<string>()
const legals = new Map<string, { key: string; taskRunId: string; readyAt: number; n: number; rating?: string; acked?: true; stopped: boolean }>() // 초안의 판마다 하나. 등급이 없으면 끝까지 검토하지 못함
const resolved = new Map<string, unknown>() // 직접 정한 요청 키 → 결과
const approved = new Map<string, string>() // 승인의 요청 키 → 발송

const start = (mail: Mail, draftId: string, status: string, key = randomUUID() as string) => mail.sends.unshift({ executionId: randomUUID(), requestKey: key.replaceAll('-', ''), approvalId: randomUUID(), status, targetId: `${draftId}-v${mail.versionNo}`, startedAt: new Date().toISOString(), externalRef: null })
const firstOf = (n: number, vendorId: number) => `d-${n}-${vendorId}${asksOf(n, vendorId, 'RFQ_MAIL').map((_, i) => `-r${i + 2}`).at(-1) ?? ''}`
// 처음 볼 때 씀
const mailOf = (work: Work, vendorId: number) => {
  const draftId = firstOf(work.n, vendorId)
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
const stateOf = (work: Work, mail: Mail) => !mail.ask ? work.made.get(mail.vendorId)! : work.closed && mail.kind !== 'NOTICE_MAIL' && mail.ask !== 'REPLY_WAIT' ? 'ENDED' : mail.ask
const move = (work: Work, mail: Mail, state: string) => void (mail.ask ? mail.ask = state : work.made.set(mail.vendorId, state))
const legalStatus = (work: Work, version: string) => { const r = legals.get(version); return !r ? undefined : !r.rating || work.now < r.readyAt ? 'LEGAL_REVIEW' : ['RISK', 'UNDETERMINED'].includes(r.rating) && !r.acked ? 'ACK_WAIT' : undefined }
// 진행 중인 법률 검토. U-116이 읽음
export const legalJobs = () => [...legals.values()]
const legalOf = (rating: string) => ({
  reviewRating: rating, requiresRiskAck: ['RISK', 'UNDETERMINED'].includes(rating), reasonText: { RISK: '정당한 사유를 밝히지 않고 단가를 낮춰 달라고 하면 부당한 단가 인하로 볼 수 있습니다.', CAUTION: '인하를 요청하는 사유를 함께 적는 편이 안전합니다.', OK: '찾은 근거에서 어긋나는 내용이 없습니다.' }[rating] ?? '비교할 거래 조건이 부족합니다.',
  facts: [{ name: 'finalAmount', value: '182000.00' }, { name: 'targetAmount', value: '170000.00' }], revisionSuggestion: rating === 'RISK' ? '수량이나 결제 조건을 바꾸는 대신 금액을 조정할 수 있는지 물어보는 내용으로 고쳐 보세요.' : undefined, missingInfo: rating === 'UNDETERMINED' ? ['이전 거래 단가'] : [],
  legalRefs: rating === 'UNDETERMINED' ? [] : [{ legalChunkId: 'law-1', articleNo: '제1조', docTitle: '시험용 거래 지침', docVersion: 'v1', effectiveDate: '2026-01-01', sourceUrl: 'https://example.com/law', excerpt: '시험용 조문입니다.' }],
})
const statusOf = (state: string, mail: Mail) => state === 'WRITING' || state === 'SUPERSEDED' ? state : state === 'ENDED' && mail.sends[0]?.status === 'SUCCEEDED' ? 'DONE' : state === 'ENDED' || state === 'CLOSED' ? 'CLOSED' : state === 'SEND_RESULT_WAIT' ? 'EXECUTING' : state !== 'DRAFT_APPROVAL_WAIT' ? 'DONE' : mail.rejected?.at(-1)?.versionNo === mail.versionNo ? 'WRITING' : 'APPROVAL_WAIT'
const checkOf = ({ vendorId, to }: Mail) => vendorId === 2 && to[0] !== 'buyer2@example.com' ? 'EMAIL_NOT_MATCHED' : 'MATCHED'

// U-074나 U-078로 접수한 초안 쓰기. 다시 만들면 아직 보내지 않은 초안을 고쳐 씀
export const askJobs: { n: number; key: string; taskRunId: string; draftId: string; fields: string[]; readyAt: number; stopped: boolean; done?: true; body?: string }[] = []
const settle = (work: Work) => {
  for (const job of askJobs) {
    if (job.n !== work.n || job.done || job.stopped || work.now < job.readyAt) continue
    job.done = true
    const mail = mails.get(job.draftId)!
    if (mail.ask !== 'WRITING') continue // 그사이 목표가 바뀌어 닫힘
    Object.assign(mail, { ask: 'DRAFT_APPROVAL_WAIT', versionNo: mail.versionNo + 1, body: job.body ?? `${work.nameOf(mail.vendorId)} 담당자님, 안녕하세요.\n\n보내 주신 견적에서 아래 내용을 확인 부탁드립니다.\n\n${job.fields.map((f) => `- ${f}`).join('\n')}\n\n감사합니다.` })
  }
}
const asksOf = (n: number, vendorId: number, kind?: string) => [...mails].filter(([, m]) => m.ask && m.kind === kind && m.n === n && m.vendorId === vendorId)
export const askAgain = (work: Work, vendorId: number, key: string, fields: string[]) => {
  settle(work)
  const old = askJobs.find((j) => j.key === key)
  if (old) return old
  const asks = asksOf(work.n, vendorId)
  if (fields.includes('paymentTerms')) return 'SEND_LIMIT_REACHED'
  if (asks.at(-1)?.[1].ask === 'SEND_RESULT_WAIT') return 'ALREADY_SENT'
  const open = asks.find(([, m]) => m.ask !== 'REPLY_WAIT')
  const draftId = open?.[0] ?? `d-${work.n}-${vendorId}-a${asks.length + 1}`
  if (open) open[1].ask = 'WRITING'
  else mails.set(draftId, { n: work.n, vendorId, versionNo: 0, to: [`sales${vendorId}@example.com`], subject: '[재문의] 글라스 리프트 핀 견적 내용 확인', body: '', sends: [], ask: 'WRITING' })
  const job = { n: work.n, key, taskRunId: randomUUID() as string, draftId, fields, readyAt: work.now + 3000, stopped: fields.includes('moq') }
  askJobs.push(job)
  return job
}

// U-078
export const writeNego = (work: Work, vendorId: number, key: string) => {
  settle(work)
  const old = asksOf(work.n, vendorId, 'NEGOTIATION_MAIL')
  if (old.at(-1)?.[1].ask === 'SEND_RESULT_WAIT') return 'ALREADY_SENT'
  if (old.filter(([, m]) => m.ask === 'REPLY_WAIT').length >= 3) return 'SEND_LIMIT_REACHED'
  const open = old.find(([, m]) => !['REPLY_WAIT', 'CLOSED', 'SUPERSEDED'].includes(m.ask!))
  const draftId = open?.[0] ?? `d-${work.n}-${vendorId}-n${old.length + 1}`
  if (open) open[1].ask = 'WRITING'
  else mails.set(draftId, { n: work.n, vendorId, versionNo: 0, to: [`sales${vendorId}@example.com`], subject: '[협상 요청] 글라스 리프트 핀 100개', body: '', sends: [], kind: 'NEGOTIATION_MAIL', ask: 'WRITING' })
  const job = { n: work.n, key, taskRunId: randomUUID() as string, draftId, fields: ['납기와 금액을 조정할 수 있는지 회신해 주세요.'], readyAt: work.now + 3000, stopped: false }
  askJobs.push(job)
  return job
}
// U-125. 업체마다 초안을 하나씩 쓰고 작업은 하나임
export const writeNotices = (work: Work, vendorIds: number[], key: string, reason: string) => {
  settle(work)
  const old = askJobs.filter((j) => j.key === key)
  if (old.length) return old
  if (reason.includes('거절') || vendorIds.some((id) => mailOf(work, id).sends[0]?.status !== 'SUCCEEDED')) return 'VENDOR_NOT_ELIGIBLE'
  const notices = vendorIds.map((id) => asksOf(work.n, id, 'NOTICE_MAIL'))
  if (notices.some((list) => list.at(-1)?.[1].ask === 'SEND_RESULT_WAIT')) return 'ALREADY_SENT'
  const taskRunId = randomUUID() as string
  const made = vendorIds.map((vendorId, i) => {
    const open = notices[i].find(([, m]) => m.ask !== 'REPLY_WAIT')
    const draftId = open?.[0] ?? `d-${work.n}-${vendorId}-t${notices[i].length + 1}`
    if (open) open[1].ask = 'WRITING'
    else mails.set(draftId, { n: work.n, vendorId, versionNo: 0, to: [`sales${vendorId}@example.com`], subject: '[안내] 글라스 리프트 핀 견적요청 종료', body: '', sends: [], kind: 'NOTICE_MAIL', ask: 'WRITING' })
    return { n: work.n, key, taskRunId, draftId, fields: [], readyAt: work.now + 3000, stopped: reason.includes('중단'), body: `${work.nameOf(vendorId)} 담당자님, 안녕하세요.\n\n견적을 요청드린 품목의 구매가 취소되어 안내드립니다.\n\n- 사유: ${reason}\n\n감사합니다.` }
  })
  askJobs.push(...made)
  return made
}
export const negoSending = (n: number, vendorId: number) => asksOf(n, vendorId, 'NEGOTIATION_MAIL').some(([, m]) => m.ask === 'SEND_RESULT_WAIT')
// 협상을 끝내면 보내지 않은 협상 메일을 닫고, 목표를 고치면 바뀐 것으로 둠
export const closeNego = (n: number, vendorId: number, as = 'CLOSED') => { for (const [, m] of asksOf(n, vendorId, 'NEGOTIATION_MAIL')) if (m.ask !== 'REPLY_WAIT' && m.ask !== 'CLOSED') m.ask = as }

// U-046. 대상에서 뺀 업체의 초안을 닫음
export const closeRfq = (work: Work, vendorId: number) => void Object.assign(mailOf(work, vendorId), { kind: 'RFQ_MAIL', ask: 'CLOSED' })

// U-022의 drafts
export const draftsOf = (work: Work, vendorId: number) => {
  settle(work)
  return [...asksOf(work.n, vendorId, 'RFQ_MAIL'), [firstOf(work.n, vendorId), mailOf(work, vendorId)] as const, ...asksOf(work.n, vendorId), ...asksOf(work.n, vendorId, 'NEGOTIATION_MAIL'), ...asksOf(work.n, vendorId, 'NOTICE_MAIL')].map(([draftId, mail]) => {
    const status = statusOf(stateOf(work, mail), mail)
    return { draftId, kind: mail.kind ?? (mail.ask ? 'REINQUIRY_MAIL' : 'RFQ_MAIL'), status, sentAt: status === 'DONE' ? mail.sends[0].startedAt : null }
  })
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
  const resolve = path.match(/^\/mail-sends\/([^/]+)\/resolve$/)
  if (resolve) {
    const { resolution, messageId, sentAt, documentClosed, evidenceNote: note = '' } = await readJson(req) as { resolution: string; messageId?: string; sentAt?: string; documentClosed?: boolean; evidenceNote?: string }
    await wait(700)
    const key = String(req.headers['idempotency-key'] ?? '')
    if (resolved.has(key)) return json(200, { data: resolved.get(key) }), true
    const mail = [...mails.values()].find((m) => m.sends.some((s) => s.executionId === resolve[1]))
    const last = mail?.sends.find((s) => s.executionId === resolve[1])
    if (!mail || !last) return fail('NOT_FOUND', '발송을 찾을 수 없습니다.'), true
    if (note.length < 10) return fail('EVIDENCE_REQUIRED', '확인한 근거를 10자 이상 입력해 주세요.'), true
    if (last.status !== 'UNKNOWN') return fail('ALREADY_COMPLETED', '결과를 확인할 수 없는 상태의 발송이 아닙니다.'), true
    if (note.includes('장애')) return fail('MAIL_UNAVAILABLE', 'ERP에서 발송 결과를 확인하지 못했습니다.'), true
    const sent = resolution === 'CONFIRMED_SENT'
    if (sent ? !sentAt || !/^[1-9]\d*$/.test(messageId ?? '') : !documentClosed) return fail('VALIDATION_FAILED', sent ? 'ERP에서 찾을 수 없는 메일 번호입니다.' : 'ERP에 남은 메일 문서를 닫았는지 확인해 주세요.'), true
    last.status = sent || note.includes('나감') ? 'SUCCEEDED' : 'NOT_PROCESSED'
    const work = workOf(mail.n)
    move(work, mail, last.status === 'SUCCEEDED' ? 'REPLY_WAIT' : work.closed && mail.kind !== 'NOTICE_MAIL' ? 'ENDED' : 'DRAFT_APPROVAL_WAIT')
    resolved.set(key, { executionId: last.executionId, status: last.status, messageId, erpLookupStatus: note.includes('나감') ? 'SENT' : note.includes('남음') ? 'QUEUED' : 'UNKNOWN', resolvedBy: 'E1001', resolvedAt: new Date().toISOString() })
    if (note.includes('유실')) return res.destroy(), true
    return json(200, { data: resolved.get(key) }), true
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
      move(workOf(mail.n), mail, 'REPLY_WAIT')
    }
    return json(200, { data: { status: last.status, result: null, lastCheckedAt: new Date().toISOString() } }), true
  }

  const draft = path.match(/^\/(?:mail-drafts|draft-versions)\/(d-(\d+)-(\d+)(?:-[antr]\d+)?)(?:-v\d+)?(\/approve|\/reject|\/fallback-review\/acknowledge|\/legal-review(?:\/acknowledge)?)?$/)
  if (!draft) return false
  await wait(300)
  const [, draftId, n, id, action] = draft
  const [work, vendorId] = [workOf(Number(n)), Number(id)]
  settle(work)
  const mail = mails.get(draftId) ?? (!/-[antr]\d+$/.test(draftId) && work.made.has(vendorId) ? mailOf(work, vendorId) : undefined)
  if (!mail) return fail('NOT_FOUND', '메일 초안을 찾을 수 없습니다.'), true
  const state = stateOf(work, mail)
  const hash = () => `${draftId}-h${mail.versionNo}`
  const version = `${draftId}-v${mail.versionNo}`
  const [review, legal, cut] = [legals.get(version), legalStatus(work, version), mail.kind === 'NEGOTIATION_MAIL' && !mail.subject.includes('금액 제외')]
  if (req.method === 'GET') return json(200, { data: {
    draftId, draftVersionId: `${draftId}-v${mail.versionNo}`, kind: mail.kind ?? (mail.ask ? 'REINQUIRY_MAIL' : 'RFQ_MAIL'), rfqVendorId: `rv-${n}-${vendorId}`, versionNo: mail.versionNo, payloadHash: mail.body ? hash() : null, to: mail.to, recipientCheck: checkOf(mail), subject: mail.subject, body: mail.body, attachments: [], status: statusOf(state, mail) === 'APPROVAL_WAIT' ? legal ?? 'APPROVAL_WAIT' : statusOf(state, mail),
    holdReason: reasonOf(work.n), needsReapproval: false, changesFromLastApproved: null, priceCutRequested: cut, legalReview: review?.rating && legal !== 'LEGAL_REVIEW' ? legalOf(review.rating) : null, isFallbackModel: vendorId === 3, fallbackAckAt: mail.acked ?? null,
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
  if (action === '/legal-review') {
    if (!cut) return fail('NO_PRICE_CUT_REQUEST', '단가 인하 요청이 없는 메일입니다.'), true
    const first = mail.subject.includes('검토 멈춤') && !review
    if (review?.key !== key) legals.set(version, { key, n: work.n, taskRunId: randomUUID(), readyAt: work.now + 3000, stopped: first, rating: first ? undefined : mail.subject.includes('문제 없음') ? 'OK' : mail.subject.includes('주의') ? 'CAUTION' : mail.subject.includes('근거 부족') ? 'UNDETERMINED' : 'RISK' })
    return json(202, { data: { taskRunId: legals.get(version)!.taskRunId } }), true
  }
  if (action === '/legal-review/acknowledge') {
    if (!review || legal === 'LEGAL_REVIEW') return fail('LEGAL_REVIEW_REQUIRED', '아직 법률 검토 결과가 없습니다.'), true
    review.acked = true
    return json(200, { data: { legalAckBy: 'E1001', legalAckAt: new Date().toISOString() } }), true
  }
  if (action !== '/approve') {
    mail.acked ??= new Date().toISOString()
    return json(200, { data: { fallbackAckAt: mail.acked } }), true
  }
  if (work.closed && mail.kind !== 'NOTICE_MAIL') return fail('LINE_CLOSED', '끝난 업무입니다.'), true
  if (mail.subject.includes('목표 변경')) return mail.ask = 'SUPERSEDED', fail('TARGET_NOT_APPROVED', '승인된 최신 협상 목표가 아닙니다.'), true
  if (work.held && mail.kind !== 'NOTICE_MAIL') return fail('BUYER_HOLD', '보류 중입니다.'), true
  if (cut && !review) return fail('LEGAL_REVIEW_REQUIRED', '단가 인하 요청이 있어 법률 근거 검토가 필요합니다.'), true
  if (legal) return fail('LEGAL_ACK_REQUIRED', '검토 결과의 사유를 먼저 확인해 주세요.'), true
  if (vendorId === 3 && !mail.acked) return fail('FALLBACK_ACK_REQUIRED', '대체 모델이 쓴 메일입니다. 먼저 확인해 주세요.'), true
  if (checkOf(mail) !== 'MATCHED') return fail('RECIPIENT_NOT_ALLOWED', '받는 사람을 확인해 주세요.'), true
  if (mail.subject.includes('ERP 대기')) return fail('ERP_NOT_READY', 'ERP에서 아직 승인되지 않았습니다.'), true
  if (mail.subject.includes('종결')) return fail('ERP_NOT_READY', 'ERP에서 종결된 구매요청입니다.', ['CLOSED']), true
  await wait(700)
  const status = mail.subject.includes('실패') ? 'FAILED' : mail.subject.includes('지연') ? 'UNKNOWN' : 'SUCCEEDED'
  start(mail, draftId, status, key)
  approved.set(key, mail.sends[0].executionId)
  move(work, mail, { FAILED: 'DRAFT_APPROVAL_WAIT', UNKNOWN: 'SEND_RESULT_WAIT', SUCCEEDED: 'REPLY_WAIT' }[status])
  console.log(`메일 발송 ${draftId} ${status}`)
  if (mail.subject.includes('유실')) return res.destroy(), true
  return json(202, { data: mail.sends[0] }), true
}
