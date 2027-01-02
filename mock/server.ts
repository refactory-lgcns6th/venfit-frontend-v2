// 백엔드가 준비되기 전에 화면을 확인하는 가짜 응답. 모양은 API 명세 v0.6을 따름. 이미지에는 들어가지 않음
// 실행: npm run mock. 로그인할 사람은 MOCK_USER로 고름(requester, buyer, norole). 오류는 MOCK_ME_ERROR=NETWORK_NOT_ALLOWED처럼 고름
// 대화에서 '끊김', '답변 유실', '한도', '장애', '긴 답'이 든 문장을 보내면 그 상황을 흉내 냄. /chat/readonly와 /chat/expired도 있음
import { randomUUID } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { answerHold, linesOf } from './hold.ts'
import { answerMail, askAgain, askJobs, closeRfq, draftsOf, legalJobs, writeNotices } from './mail.ts'
import { answerNego, proposals } from './nego.ts'
import { answerQuotes, latestOf, sentOf } from './quotes.ts'
import { answerReply, needsReply } from './reply.ts'

const users = {
  requester: { empNo: 'E1001', displayName: '신상혁', roles: ['REQUESTER'], erpScopes: ['erp.write'] },
  buyer: { empNo: 'E2001', displayName: '한지산', roles: ['BUYER'], erpScopes: ['erp.write'] },
  norole: { empNo: 'E9001', displayName: '김새봄', roles: [], erpScopes: [] },
}
const me = users[(process.env.MOCK_USER ?? 'buyer') as keyof typeof users]
const status: Record<string, number> = { VERSION_MISMATCH: 409, DRAFT_NOT_EDITABLE: 409, LAST_LINE: 409, ALREADY_REGISTERED: 409, ITEM_AMBIGUOUS: 422, ERP_FORBIDDEN: 403, AUTH_REQUIRED: 401, FORBIDDEN: 403, NETWORK_NOT_ALLOWED: 403, NOT_FOUND: 404, VALIDATION_FAILED: 422, ERP_UNAVAILABLE: 503, MAIL_UNAVAILABLE: 503, SESSION_READ_ONLY: 409, RETENTION_EXPIRED: 410, USAGE_LIMIT_REACHED: 429, LINE_CLOSED: 409, RFQ_ALREADY_SENT: 409, VENDOR_NOT_ELIGIBLE: 422, FALLBACK_ACK_REQUIRED: 409, NO_VALID_QUOTE: 409, NO_TARGET_SELECTED: 422, RECOMMENDATION_IN_PROGRESS: 409, METADATA_LIMIT_REACHED: 429, SEND_LIMIT_REACHED: 429, REVIEW_VERSION_STALE: 409, NEGOTIATION_NOT_CLOSED: 409, REASON_REQUIRED: 422, BUYER_HOLD: 409, ALREADY_SENT: 409, ERP_NOT_READY: 409, RECIPIENT_NOT_ALLOWED: 422, ALREADY_SELECTED: 409, ALREADY_COMPLETED: 409, EVIDENCE_REQUIRED: 422, SCAN_PENDING: 423 }

type Message = { chatMessageId: string; turnId: string; role: 'USER' | 'ASSISTANT'; content: string; refs: null; createdAt: string }
const chats = new Map<string, Message[]>()
type Summary = { conversationId: string; lastActiveAt: string; isReadOnly: boolean; linkStatus: string; prNos: string[]; items: { itemCode: string; itemName: string }[]; hasActiveWork: boolean }
const summaries = new Map<string, Summary>()
const paused = new Set<string>() // 이어 쓸 수 있는 대화. 읽기 전용인 것과 쓸 수 있는 것이 하나씩임
// 지난 대화. MOCK_LIST=empty면 없음, partial이면 일부 실패, fail이면 조회 실패
for (const [i, itemName] of (process.env.MOCK_LIST === 'empty' ? [] : ['글라스 리프트 핀', '진공 오링', '세라믹 히터', '육각볼트 M8', '리니어 가이드', '볼 스크류', '에어 실린더', '압력 센서', '쿼츠 튜브', '필터 카트리지', '서보 모터', '커플링', '베어링 6204', '석영 윈도우']).entries()) {
  const conversationId = randomUUID()
  const lastActiveAt = new Date(Date.now() - (i + 1) * 7 * 3600_000).toISOString()
  const registered = i % 5 !== 1
  if (i === 6 || i === 7) paused.add(conversationId)
  summaries.set(conversationId, { conversationId, lastActiveAt, isReadOnly: i % 7 === 6, linkStatus: registered ? 'LINKED' : 'BEFORE_REGISTRATION', prNos: registered ? [`PR-2026-${i === 12 ? 1002 : 1000 + i}`] : [], items: [{ itemCode: `VDF-${100 + i}`, itemName }], hasActiveWork: i % 3 !== 2 && i % 7 !== 6 })
  chats.set(conversationId, [{ chatMessageId: randomUUID(), turnId: conversationId, role: 'USER', content: `${itemName} 견적을 알려 주세요`, refs: null, createdAt: lastActiveAt }, { chatMessageId: randomUUID(), turnId: conversationId, role: 'ASSISTANT', content: '가짜 응답이에요.', refs: null, createdAt: lastActiveAt }])
}
// 알림. 40초마다 하나씩 새로 옴. MOCK_ALERTS=empty면 없음, partial이면 일부 실패, error면 조회 실패
type Alert = { notificationId: string; kind: string; message: string; targetRef: { purchaseRequestLineIds: string[]; draftId?: string } | null; purchaseRequestId?: string; createdAt: string; readAt: string | null }
const kinds: [string, string, ...number[]][] = [['REPLY_STATUS', '글라스 리프트 핀 견적이 2곳 중 1곳에서 왔습니다.', 0], ['BUYER_REPLY_NEEDED', '대성기공이 세라믹 히터의 납품 장소를 물었습니다.', 2], ['NEW_PR', '품목이 2개인 구매요청이 등록됐습니다.', 3, 4], ['UNROUTED_EVENT', '어느 견적요청의 회신인지 알 수 없는 메일이 왔습니다.'], ['HUMAN_REVIEW', 'ERP 전송 결과를 확인해 주세요.', 2, 12], ['REPLY_STATUS', '육각볼트 M8의 새 견적을 확인했습니다.', 1033]]
const alerts: Alert[] = []
const streams = new Set<ServerResponse>()
const alertMode = process.env.MOCK_ALERTS
const notify = (at: number) => {
  const [kind, message, ...lines] = kinds[alerts.length % kinds.length]
  const alert: Alert = { notificationId: randomUUID(), kind, message, targetRef: lines.length ? { purchaseRequestLineIds: lines.map((i) => `line-${i}`), ...(kind === 'HUMAN_REVIEW' && { draftId: `erp-${lines[0]}` }), ...(lines[0] === 1033 && { quoteId: 'q-12' }) } : null, ...(lines.length && { purchaseRequestId: `pr-${lines[0]}` }), createdAt: new Date(at).toISOString(), readAt: null }
  alerts.unshift(alert)
  for (const s of streams) s.write(`event: ${kind}\nid: ${alert.notificationId}\ndata: ${JSON.stringify(alert)}\n\n`)
}
if (!alertMode) {
  for (let i = 24; i > 0; i--) { notify(Date.now() - i * 5 * 3600_000); if (i > 3) alerts[0].readAt = alerts[0].createdAt }
  setInterval(() => notify(Date.now()), 40_000)
}
const answered = new Map<string, string>() // clientMessageId → turnId
let failedOnce = false
const viewed = new Set<string>() // 한 번 조회한 근거

// /chat/line-1002처럼 열면 그 품목의 대화임. 번호마다 추천 결과가 다르고 나머지는 3곳을 추천함. line-1016은 품목이 둘임
const SOURCES = ['BASE', 'BASE', 'CUSTOMER_ITEM', 'PR_EXTRA', 'BUYER_ADDED']
type Criterion = { criterionKey: string; criterionSource: string; isRequired: boolean; text: string; isAmbiguous?: boolean; metaCode?: string }
type Judgment = { criterionKey: string; criterionSource: string; isRequired: boolean; verdict: string; reason: string; unknownReason?: string }
const runOf = (n: number) => {
  const judge = (met: number, unmet: number, unknown: number) => [...Array(met).fill('MET'), ...Array(unmet).fill('UNMET'), ...Array(unknown).fill('UNKNOWN')].map((verdict, i) => ({ criterionKey: `k${i}`, criterionSource: SOURCES[i], isRequired: i === 0, verdict, reason: '가짜 판정' }))
  const all = [
    ['한빛정밀', true, 'TRADABLE', 'VERIFIED', 4, judge(5, 0, 0), '요청 규격이 모두 일치하고 같은 품목을 납품한 실적이 있음'],
    ['대성기공', true, 'TRADABLE', 'PARTIAL', 3, judge(4, 0, 1), '규격 4개 중 3개가 일치함. 표면 처리 방식은 견적요청에서 확인이 필요함'],
    ['새론테크', false, 'UNREGISTERED', 'VERIFIED', 4, judge(3, 1, 1), '규격은 모두 일치하지만 거래 실적이 없음'],
    ['미래하이텍', false, 'UNREGISTERED', 'PENDING', null, judge(3, 0, 2), '규격 대조를 마치지 못해 나머지 조건으로 평가함'],
    ['동서볼트', true, 'TRADABLE', 'NOT_MATCHED', 0, judge(2, 2, 1), '대체 규격만 취급해 확인이 필요함'],
  ].map(([vendorName, isExistingSupplier, erpTradingStatus, specMatch, matchedSpecCount, judgments, reason], i) => ({ evalCandidateId: `c${i}`, vendorId: i + 1, vendorName, isExistingSupplier, erpTradingStatus, status: 'RECOMMENDABLE', rank: i + 1, shownRound: 1, reason, specMatch, matchedSpecCount, totalSpecCount: 4, judgments }))
  const run = { evalRunId: `run-${n}`, trigger: 'PR_REGISTERED', status: 'DONE', result: 'RECOMMENDED' as string | null, noneReason: null as string | null, criteria: ['같은 규격 취급', '납품 실적', '납기 2주 이내', '품질 인증', '시험 성적서 제공'].map((text, i): Criterion => ({ criterionKey: `k${i}`, criterionSource: SOURCES[i], isRequired: i === 0, text, ...(i !== 3 && { metaCode: `M${i}` }) })), exclusions: [{ reason: 'CLOSED', count: 2 }, { reason: 'REQUIRED_UNKNOWN', count: 1 }], shownRounds: 1, hasMore: false, isFallbackModel: n === 1008, fallbackAckAt: acked.get(n) ?? null, vendors: all.slice(0, 3) }
  const none = { result: 'NONE', vendors: [] }
  const criteria = run.criteria.filter((c) => c.criterionSource !== 'BUYER_ADDED') // 등록할 때는 담당자가 추가한 조건이 없음
  if (n === 1002) return { ...run, hasMore: !more.key, vendors: more.key ? [...all, ...['가온정공', '다온테크'].map((vendorName, i) => ({ ...all[2], evalCandidateId: `m${i}`, vendorId: 11 + i, vendorName, rank: 6 + i, shownRound: 2, reason: '같은 조건에서 다음 순위로 평가됨' }))] : all }
  if (n === 1005) return { ...run, ...none, noneReason: 'NO_CANDIDATE', exclusions: [] }
  if (n === 1007 && !searched.has(n)) { searched.add(n); return { ...run, status: 'EVALUATING', result: null, exclusions: [], vendors: [] } } // 다음 조회부터 끝나 있음
  if (n === 1010) return { ...run, ...none }
  if (n === 1011) return { ...run, ...none, criteria, result: 'LOOKUP_FAILED', exclusions: [] }
  if (n === 1014) return { ...run, ...none, criteria, status: 'STOPPED', result: null, exclusions: [] }
  return n === 1013 ? undefined : run
}
const searched = new Set<number>()
const acked = new Map<number, string>() // 대체 모델의 추천을 재확인한 시각
const targets = new Map<number, Set<number>>([[1003, new Set([1, 9])]]) // 고른 업체. PR-2026-1003은 표에 없는 업체도 골라져 있음
const closed = new Map([[1001, { closedReason: 'PR_DELETED', closedAt: '2026-12-26T05:30:00Z' }], [1013, { closedReason: 'LINE_DELETED', closedAt: '2026-12-27T00:10:00Z' }], [1032, { closedReason: 'LINE_DELETED', closedAt: '2026-12-27T00:10:00Z' }]]) // ERP에서 삭제돼 끝난 품목
const heldAt = new Map<number, number>([[1019, Date.now()], [1031, Date.now()]]) // 보류한 품목과 시각. 작업의 시계가 멈춤
const clock = (n: number) => heldAt.get(n) ?? Date.now()
// 견적요청. made는 초안을 만든 업체와 상태임. 납품 장소에 '거절', '중단', '유실', '삭제'를 쓰면 그 상황을 흉내 냄
type Rfq = { conditions: { deliveryPlace?: string; paymentTerms?: string }; replyDeadline: string; deadlines: Map<number, string>; made: Map<number, string>; key?: string; taskRunId?: string; readyAt: number; ids: number[]; stopped?: boolean; late?: boolean }
const rfqs = new Map<number, Rfq>()
const decisions = new Set<string>() // U-063으로 저장한 요청의 키
const rfqOf = (n: number) => {
  const rfq = rfqs.get(n) ?? { conditions: n === 1002 ? { deliveryPlace: '아산 1공장' } : {}, replyDeadline: new Date(Date.now() + 7 * 86400_000).toISOString(), deadlines: new Map<number, string>(), made: new Map<number, string>(n === 1002 ? [[2, 'NO_REPLY'], [3, 'DRAFT_APPROVAL_WAIT'], [5, 'REPLY_CHECK_WAIT']] : n === 1012 ? [[9, 'REPLY_WAIT']] : n === 1025 ? [[1, 'QUOTED'], [2, 'QUOTED'], [3, 'QUOTE_REVIEW'], [4, 'NO_REPLY'], [5, 'REPLIED_NO_QUOTE']] : n === 1013 ? [[1, 'ENDED'], [2, 'ENDED'], [4, 'ENDED']] : n === 1031 ? [[1, 'DRAFT_APPROVAL_WAIT']] : n === 1032 ? [[1, 'SEND_RESULT_WAIT'], [2, 'ENDED']] : n === 1033 ? [[1, 'QUOTE_REVIEW'], [2, 'REPLIED_NO_QUOTE'], [3, 'REPLY_CHECK_WAIT'], [4, 'NO_REPLY'], [5, 'REPLY_WAIT'], [6, 'QUOTE_REVIEW'], [7, 'QUOTED'], [8, 'QUOTE_REVIEW']] : []), readyAt: 0, ids: [] }
  rfqs.set(n, rfq)
  if (rfq.ids.length && clock(n) >= rfq.readyAt) {
    for (const id of rfq.stopped ? [] : rfq.ids) {
      rfq.made.set(id, 'DRAFT_APPROVAL_WAIT')
      targets.get(n)?.delete(id)
    }
    rfq.ids = []
  }
  return rfq
}
// 업체별 기한. 회신이 없는 업체는 어제 끝난 것으로 봄
const deadlineOf = (rfq: Rfq, id: number) => rfq.deadlines.get(id) ?? (rfq.made.get(id) === 'NO_REPLY' ? new Date(started - 86400_000).toISOString() : rfq.replyDeadline)
const started = Date.now()
const nameOf = (id: number) => runOf(1002)!.vendors.find((v) => v.vendorId === id)?.vendorName as string ?? ({ 7: '우진정공', 8: '세명정밀' }[id] ?? '성진볼트')
const workOf = (n: number) => ({ ...rfqOf(n), n, nameOf, closed: closed.has(n), held: heldAt.has(n), now: clock(n) })
const more = { key: '', taskRunId: '', readyAt: Infinity } // PR-2026-1002에서 추가 후보를 찾는 작업. 업체는 접수할 때 나오고 작업은 5초 걸림
// U-045. 품목마다 세 번 중 한 번은 이미 스스로 조사한 것으로 봄. 셋째 업체만 고르면 끝까지 조사하지 못하고, PR-2026-1010은 조사한 뒤 추천이 나옴
// U-044도 새 실행이라 같은 목록에 둠. 문구에 '실패'가 있으면 끝까지 하지 못하고, '모호'가 있으면 모든 업체에서 판단하지 못함. 나머지 조건은 첫째 업체만 맞지 않음
// 보류하는 동안 멈춰 있던 만큼 작업이 늦게 끝남
const onHeld = (n: number, held: boolean) => {
  if (held) return void (heldAt.has(n) || heldAt.set(n, Date.now()))
  const since = clock(n)
  heldAt.delete(n)
  for (const job of [...rfqs.has(n) ? [rfqs.get(n)!] : [], ...n === 1002 ? [more] : [], ...digs.get(n) ?? [], ...[...askJobs, ...legalJobs()].filter((j) => j.n === n), ...proposals.filter((j) => j.n === n)]) if (job.readyAt > since) job.readyAt += Date.now() - since
}
type Dig = { key: string; taskRunId: string; readyAt: number; stopped: boolean; targets: { vendorId: number; metaCodes: string[] }[]; conditions?: { text: string; isRequired: boolean }[]; removes?: string[] }
const digs = new Map<number, Dig[]>()
const dugOf = (n: number, before = false) => {
  const first = runOf(n)
  const done = (digs.get(n) ?? []).filter((d) => !d.stopped && clock(n) >= d.readyAt).slice(0, before ? -1 : undefined)
  if (!first || !done.length) return first
  const run = first.status === 'DONE' && first.result !== 'LOOKUP_FAILED' ? first : runOf(1000)! // 첫 추천을 마치지 못했어도 다시 추천하면 결과가 나옴
  const found = (vendorId: number, i: number) => done.some((d) => !d.conditions && (!d.targets.length || d.targets.some((t) => t.vendorId === vendorId && t.metaCodes.includes(`M${i}`))))
  const vendors = (run.vendors.length ? run : runOf(1000)!).vendors.map((v) => ({ ...v, judgments: (v.judgments as Judgment[]).map((j, i) => j.verdict === 'UNKNOWN' && i !== 3 && found(v.vendorId as number, i) ? { ...j, verdict: 'MET' } : j) }))
  const next = { ...run, evalRunId: `run-${n}-${done.length}`, trigger: done.at(-1)!.conditions ? 'ADDED_CONDITION' : 'EVIDENCE_REQUEST' }
  if (!run.vendors.length && done.every((d) => d.conditions)) return next
  const removed = [...done.flatMap((d) => d.removes ?? []), ...run.criteria.map((c) => c.criterionKey).filter((key) => !first.criteria.some((c) => c.criterionKey === key))]
  const added = done.flatMap((d, k) => (d.conditions ?? []).map((c, i): Criterion => ({ criterionKey: `B${k}-${i}`, criterionSource: 'BUYER_ADDED', ...c, isAmbiguous: c.text.includes('모호') }))).filter((c) => !removed.includes(c.criterionKey))
  const judged = vendors.map((v, i) => ({ ...v, judgments: [...v.judgments.filter((j) => !removed.includes(j.criterionKey)), ...added.map((c) => ({ criterionKey: c.criterionKey, criterionSource: c.criterionSource, isRequired: c.isRequired, verdict: c.isAmbiguous ? 'UNKNOWN' : i ? 'MET' : 'UNMET', reason: '가짜 판정', ...(c.isAmbiguous && { unknownReason: 'AMBIGUOUS' }) }))] }))
  const out = judged.filter((v) => v.judgments.some((j) => j.isRequired && j.verdict !== 'MET'))
  const kept = [...judged.slice(added.length ? 1 : 0), ...judged.slice(0, added.length ? 1 : 0)].filter((v) => !out.includes(v)).map((v, i) => ({ ...v, rank: i + 1, ...(added.length && { reason: `추가한 조건까지 보고 다시 평가함. ${v.reason}` }) }))
  const exclusions = [...run.exclusions, ...(out.length ? [{ reason: added.some((c) => c.isRequired && c.isAmbiguous) ? 'REQUIRED_UNKNOWN' : 'REQUIRED_UNMET', count: out.length }] : [])]
  return { ...next, result: kept.length ? 'RECOMMENDED' : 'NONE', criteria: [...run.criteria.filter((c) => !removed.includes(c.criterionKey)), ...added], exclusions, vendors: kept }
}
let lineReads = 0

type Line = { purchaseRequestLineId: string; lineNo: number; rawText: string; itemName: string; erpItemCode: string | null; lineStatus: string; requestedQty: string; requestedUom: string; erpQty?: string; erpUom?: string; missingFields: string[]; needsReconfirm: string[]; holdReason?: string; conversionEvidence?: unknown; specs?: unknown; requestedDeliveryDate?: string | null }
type Draft = { purchaseRequestId: string; versionNo: number; status: string; lines: Line[]; conflict?: boolean; similar?: boolean; stale?: number; broken?: boolean; submit?: string; cancel?: string; edit?: string; key?: string; erpPrNo?: string; rejectReason?: string; rejectedLines?: unknown[] }
const drafts = new Map<string, Draft>() // 대화마다 초안 하나
const consents = new Map<string, { includedLines: { rawText: string; itemName: string; requestedQty: string | null; requestedUom: string | null; specs?: unknown; missingFields?: string[] }[]; text: string; consent?: string }>() // 대화와 턴마다 용역 제외 동의
const lineIdsOf = (id: string) => id === 'line-1016' ? [id, `${id}-2`] : id.startsWith('line-') ? [id] : []

// 품목 대화는 처음 열 때 만듦
const openLine = (id: string) => {
  if (!lineIdsOf(id).length) return
  const log: Message[] = [{ chatMessageId: randomUUID(), turnId: id, role: 'USER', content: `PR-2026-${id.slice(5)} 업체 추천해 줘`, refs: null, createdAt: new Date().toISOString() }, { chatMessageId: randomUUID(), turnId: id, role: 'ASSISTANT', content: '추천 결과를 정리했어요. 업체를 확인해 주세요.', refs: null, createdAt: new Date().toISOString() }]
  chats.set(id, log)
  if (id !== 'line-1013') summaries.set(id, { conversationId: id, lastActiveAt: new Date().toISOString(), isReadOnly: false, linkStatus: 'LINKED', prNos: [`PR-2026-${id.slice(5)}`], items: [{ itemCode: id, itemName: '육각볼트 M8' }], hasActiveWork: true })
  return log
}

// 화면을 새로 고치거나 닫아 끊긴 요청만 넘김. 다른 오류는 그대로 서버를 멈춤
process.on('unhandledRejection', (e) => { if ((e as { code?: string }).code !== 'ECONNRESET') throw e })

const mapped = new Map<string, string>() // 확정한 ERP 대응과 그 대상

createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://localhost')
  const cookies = req.headers.cookie ?? ''
  const loggedIn = cookies.includes('VENFIT_SESSION=mock')
  const json = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
  const fail = (code: string, message: string, details: unknown[] = []) => json(status[code] ?? 409, { error: { code, message, details, traceId: 'mock' } })

  const alert = url.pathname.match(/^\/api\/v1\/notifications(?:\/(stream)|\/([^/]+)\/read)?$/)
  if (alert) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    if (alert[2]) {
      if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
      const found = alerts.find((a) => a.notificationId === alert[2])
      if (req.method !== 'POST' || !found) return fail('NOT_FOUND', '알림을 찾을 수 없습니다.')
      found.readAt ??= new Date().toISOString()
      return json(200, { data: { readAt: found.readAt } })
    }
    if (alertMode === 'error') return fail('ERP_UNAVAILABLE', '알림을 불러오지 못했습니다.')
    if (alert[1]) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      res.write(': 연결됨\n\n')
      streams.add(res)
      return res.on('close', () => streams.delete(res))
    }
    const found = url.searchParams.get('unreadOnly') === 'true' ? alerts.filter((a) => !a.readAt) : alerts
    const from = Math.max(0, found.findIndex((a) => a.notificationId === url.searchParams.get('cursor')) + 1)
    const page = found.slice(from, from + 20)
    return json(200, { data: page, meta: { nextCursor: from + 20 < found.length ? page.at(-1)!.notificationId : null, partial: alertMode === 'partial' } })
  }

  // MOCK_TODO=empty면 할 일 없음, partial이면 일부 실패, fail이면 조회 실패
  const todo = process.env.MOCK_TODO
  if (url.pathname === '/api/v1/briefing') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(300)
    if (todo === 'fail') return fail('ERP_UNAVAILABLE', '가짜 오류입니다.')
    const task = (type: string, i: number, days?: number, vendorName?: string, onHold = false) => ({ type, purchaseRequestId: `pr-${i}`, purchaseRequestLineId: `line-${i}`, vendorName, dueAt: days === undefined ? undefined : new Date(Date.now() + days * 86400_000).toISOString(), nextAction: null, onHold })
    const groups = todo === 'empty' ? { OVERDUE: [], DUE_TODAY: [], UPCOMING: [], NO_DUE: [] } : {
      OVERDUE: [task('DEADLINE', 3, -1, '한빛정밀')],
      DUE_TODAY: [task('VENDOR_QUESTION', 2, 0.001, '대성기공')],
      UPCOMING: [task('APPROVAL_PENDING', 4, 2, '새론테크')],
      NO_DUE: [task('REPLY_ARRIVED', 0, undefined, '미래하이텍'), task('RECOMMENDATION_DONE', 7, undefined, undefined, true), task('VENDOR_SELECTION_PENDING', 9), task('NEW_PR', 99)],
    }
    return json(200, { data: { groups, asOf: new Date().toISOString() }, meta: { partial: todo === 'partial', failedSources: todo === 'partial' ? ['REPLY_ARRIVED'] : [] } })
  }
  if (url.pathname === '/api/v1/purchase-requests' && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    const prNo = url.searchParams.get('prNo')
    const stageOf = (i: number) => ({ status: i === 8 ? 'DELETED' : 'REGISTERED', stage: [null, 'RFQ', 'COMPARE', 'ERP_TRANSFER'][i] ?? null, onHold: i === 2, ...(i === 8 && { deletedAt: '2026-12-26T05:30:00Z' }), asOf: new Date().toISOString() })
    if (prNo) return json(200, { data: /^PR-2026-\d+$/.test(prNo) && prNo !== 'PR-2026-1009' ? [{ purchaseRequestId: `pr-${prNo.slice(8)}`, erpPrNo: prNo, ...stageOf(Number(prNo.slice(8)) - 1000) }] : [], meta: { nextCursor: null, partial: false } }) // AI 사용량과 진행 단계에서 PR 번호로 찾음. 1008은 삭제됨
    await wait(300)
    if (todo === 'fail') return fail('ERP_UNAVAILABLE', '가짜 오류입니다.')
    const mine = todo === 'empty' ? [] : [0, 1, 2, 3].map((i) => ({ purchaseRequestId: `pr-${i}`, erpPrNo: `PR-2026-${1000 + i}`, ...stageOf(i), registeredAt: new Date(Date.now() - i * 30 * 3600_000).toISOString(), itemNames: i === 1 ? ['진공 오링', '세라믹 히터'] : [[...summaries.values()][i].items[0].itemName], lineCount: i === 1 ? 2 : 1 }))
    return json(200, { data: mine, meta: { nextCursor: null, partial: todo === 'partial' } })
  }

  // U-132, U-133. V31은 확정한 뒤 응답이 끊기고 MAT-049는 그사이 다른 대상으로 확정됨
  const mapping = url.pathname.match(/^\/api\/v1\/erp-code-mappings(?:\/([^/]+)\/confirm)?$/)
  if (mapping && req.method === (mapping[1] ? 'POST' : 'GET')) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(300)
    const candidate = { vendorId: null, termId: null, rawText: null, context: null }
    const all = [
      { tenantCodeMapId: 'map-1', mapKind: 'ERP_VENDOR_CODE', sourceKey: 'V30', sourceText: '한빛정밀(주)', candidates: [{ ...candidate, vendorId: 1, name: '한빛정밀' }, { ...candidate, vendorId: 2, name: '한빛정밀' }] },
      { tenantCodeMapId: 'map-2', mapKind: 'ERP_VENDOR_CODE', sourceKey: 'V31', sourceText: '동서볼트', candidates: [{ ...candidate, vendorId: 5, name: '동서볼트' }] },
      { tenantCodeMapId: 'map-3', mapKind: 'ERP_ITEM_CODE', sourceKey: 'MAT-047', sourceText: '리프트 핀', candidates: [{ ...candidate, termId: 'term-1', name: '리프트 핀', rawText: '리프트 핀', context: { 재질: '석영' } }, { ...candidate, termId: 'term-2', name: '리프트 핀', rawText: 'LIFT PIN', context: { 재질: '세라믹' } }] },
      { tenantCodeMapId: 'map-4', mapKind: 'ERP_ITEM_CODE', sourceKey: 'MAT-048', sourceText: '특수 가공품', candidates: [] },
      { tenantCodeMapId: 'map-5', mapKind: 'ERP_ITEM_CODE', sourceKey: 'MAT-049', sourceText: '오링', candidates: [{ ...candidate, termId: 'term-3', name: '오링', rawText: 'O-RING' }] },
    ].filter((m) => !mapped.has(m.tenantCodeMapId)).map((m) => ({ ...m, status: 'CANDIDATE', confirmedBy: null, confirmedAt: null }))
    const from = Number(url.searchParams.get('cursor') ?? 0)
    if (!mapping[1]) return json(200, { data: all.slice(from, from + 4), meta: { nextCursor: all.length > from + 4 ? String(from + 4) : null, hasMore: all.length > from + 4 } })
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    const target = JSON.stringify(await readJson(req))
    if (mapping[1] === 'map-5') mapped.set('map-5', '다른 대상')
    if (mapped.has(mapping[1]) && mapped.get(mapping[1]) !== target) return fail('VALIDATION_FAILED', '이미 다른 대상으로 확정된 대응은 변경할 수 없습니다.')
    if (!mapped.has(mapping[1]) && !all.some((m) => m.tenantCodeMapId === mapping[1])) return fail('NOT_FOUND', '코드 대응 항목을 찾을 수 없습니다.')
    const first = !mapped.has(mapping[1])
    mapped.set(mapping[1], target)
    if (mapping[1] === 'map-2' && first) return res.destroy()
    return json(200, { data: { tenantCodeMapId: mapping[1], status: 'CONFIRMED', confirmedBy: me.empNo, confirmedAt: new Date().toISOString() } })
  }

  const scope = url.pathname.match(/^\/api\/v1\/chat\/sessions\/([^/]+)\/scope-consent$/)
  if (scope && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    const { turnId, consent } = await readJson(req) as { turnId: string; consent: string }
    const asked = consents.get(`${scope[1]} ${turnId}`)
    if (!asked || asked.text.includes('동의 없음')) return fail('NOT_FOUND', '대상을 찾을 수 없습니다.')
    if (asked.text.includes('동의 보존')) return fail('RETENTION_EXPIRED', '보존 기간이 지난 대화입니다.')
    if (consent === 'AGREED' && asked.text.includes('동의 잠김')) return fail('DRAFT_NOT_EDITABLE', '지금은 고칠 수 없는 구매요청입니다.')
    await wait(300)
    const first = !asked.consent
    asked.consent ??= consent
    if (first && consent === 'AGREED') drafts.set(scope[1]!, { purchaseRequestId: randomUUID(), versionNo: 1, status: 'ANSWER_WAIT', lines: asked.includedLines.map((l, i) => ({ ...l, purchaseRequestLineId: randomUUID(), lineNo: i + 1, erpItemCode: null, lineStatus: 'NEEDS_ANSWER', missingFields: ['requestedDeliveryDate', ...(l.requestedQty ? [] : ['requestedQty', 'requestedUom']), ...(l.missingFields?.includes('specs') ? ['specs'] : [])], needsReconfirm: [], specs: l.specs ?? null, requestedDeliveryDate: null })) as Draft['lines'] })
    if (first && asked.text.includes('동의 유실')) return res.destroy()
    const { purchaseRequestId, versionNo, lines, status: now } = asked.consent === 'AGREED' ? drafts.get(scope[1]!)! : { lines: [] } as Partial<Draft>
    return json(200, { data: { consent: asked.consent, purchaseRequestId, versionNo, lines, status: now } })
  }

  const submit = url.pathname.match(/^\/api\/v1\/purchase-requests\/([^/]+)\/(submit|submission|cancel)$/)
  if (submit) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    const draft = [...drafts.values()].find((d) => d.purchaseRequestId === submit[1])
    if (!draft) return fail('NOT_FOUND', '구매요청을 찾을 수 없습니다.')
    if (submit[2] === 'submission') {
      if (!['SUBMITTING', 'RESULT_WAIT', 'CORRECTION_WAIT', 'REGISTERED', 'CANCELLED'].includes(draft.status)) return fail('NOT_FOUND', '제출한 구매요청이 없습니다.')
      const { status, purchaseRequestId, erpPrNo = null, rejectReason = null, rejectedLines = [] } = draft
      if (status === 'RESULT_WAIT') Object.assign(draft, { status: 'REGISTERED', erpPrNo: 'PR-2026-3001' }) // 다음 확인부터 등록됨
      return json(200, { data: { status, purchaseRequestId, erpPrNo, erpDocStatus: null, lines: [], rejectReason, rejectedLines, lastCheckedAt: new Date().toISOString() } })
    }
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (submit[2] === 'cancel') {
      await wait(500)
      const how = draft.cancel
      draft.cancel = undefined
      if (how === '취소 오류') return fail('ERP_UNAVAILABLE', '잠시 뒤 다시 시도해 주세요.')
      if (how === '이미 등록') { draft.status = 'REGISTERED'; draft.erpPrNo = 'PR-2026-3001' }
      if (how === '취소 지연') draft.status = 'RESULT_WAIT'
      if (draft.status === 'REGISTERED') return fail('ALREADY_REGISTERED', '이미 등록된 구매요청입니다.')
      if (draft.status === 'RESULT_WAIT') return json(200, { data: { status: 'RESULT_WAIT', executionId: randomUUID() } })
      draft.status = 'CANCELLED'
      return how === '취소 유실' ? res.destroy() : json(200, { data: { status: 'CANCELLED' } })
    }
    const { confirmedVersionNo } = await readJson(req) as { confirmedVersionNo: number }
    await wait(500)
    if (draft.key !== req.headers['idempotency-key']) {
      if (draft.status === 'REGISTERED') return fail('ALREADY_REGISTERED', '이미 등록된 구매요청입니다.')
      if (draft.submit === '등록 차단') return fail('ERP_FORBIDDEN', 'ERP 쓰기 권한이 없습니다.')
      if (draft.submit === '등록 누락') return json(422, { error: { code: 'MISSING_REQUIRED', message: '품목행의 필수 등록 정보를 확인해 주세요.', details: draft.lines.map((l) => ({ field: 'specs', lineId: l.purchaseRequestLineId })), traceId: 'mock' } })
      if (draft.conflict) { draft.versionNo += 1; draft.conflict = false }
      if (confirmedVersionNo !== draft.versionNo || !['CONFIRM_WAIT', 'CORRECTION_WAIT'].includes(draft.status)) return fail('VERSION_MISMATCH', '최신 구매요청 초안을 다시 확인해 주세요.')
      draft.key = String(req.headers['idempotency-key'])
      const how = draft.submit
      draft.submit = undefined
      draft.status = how === '등록 지연' ? 'RESULT_WAIT' : how === '등록 거절' || how === '등록 금지' ? 'CORRECTION_WAIT' : 'REGISTERED'
      if (draft.status === 'REGISTERED') draft.erpPrNo = 'PR-2026-3001'
      if (how === '등록 금지') draft.rejectReason = 'ERP 등록 권한이 없습니다.'
      if (how === '등록 거절') {
        draft.rejectReason = 'ERP가 응답하지 않아 처리하지 않았습니다.'
        draft.rejectedLines = [{ purchaseRequestLineId: draft.lines[0].purchaseRequestLineId, reason: '사용이 중지된 품목코드' }]
      }
      if (how === '응답 유실') return res.destroy()
      if (how === '등록 금지') return fail('ERP_FORBIDDEN', 'ERP 등록 권한이 없습니다.')
    }
    const talk = summaries.get([...drafts].find(([, d]) => d === draft)![0])
    if (talk && draft.status === 'REGISTERED') Object.assign(talk, { linkStatus: 'LINKED', prNos: [draft.erpPrNo], items: draft.lines.map((l) => ({ itemCode: l.erpItemCode, itemName: l.itemName })) })
    return json(202, { data: { executionId: randomUUID(), status: 'STARTED' } })
  }

  const edit = url.pathname.match(/^\/api\/v1\/purchase-requests\/([^/]+)\/(?:draft|lines\/([^/]+?)(\/item-selection)?)$/)
  if (edit) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    const draft = [...drafts.values()].find((d) => d.purchaseRequestId === edit[1])
    if (!draft) return fail('NOT_FOUND', '구매요청을 찾을 수 없습니다.')
    if (req.method === 'GET' && !edit[2]) {
      if (draft.broken) { draft.broken = false; return fail('ERP_UNAVAILABLE', '잠시 뒤 다시 시도해 주세요.') }
      return json(200, { data: draft.stale ? { ...draft, versionNo: draft.versionNo - draft.stale--, lines: [] } : draft })
    }
    const line = draft.lines.find((l) => l.purchaseRequestLineId === edit[2])
    if (!(edit[3] ? ['POST'] : ['PATCH', 'DELETE']).includes(req.method!) || !line) return fail('NOT_FOUND', '품목을 찾을 수 없습니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    const { itemCode, unregistered, candidatesChecked, manualConversion: manual, ...change } = req.method === 'DELETE' ? {} as never : await readJson(req) as { itemCode?: string; unregistered?: true; candidatesChecked?: boolean; manualConversion?: { quantityPerUnit: string; unit: string } } & Partial<Line>
    await wait(300)
    if (draft.conflict) { draft.versionNo += 1; draft.conflict = false }
    if (['SUBMITTING', 'RESULT_WAIT', 'REGISTERED', 'CANCELLED'].includes(draft.status)) return fail('DRAFT_NOT_EDITABLE', '지금은 고칠 수 없는 구매요청입니다.')
    if (req.headers['if-match'] !== String(draft.versionNo)) return fail('VERSION_MISMATCH', '초안이 바뀌었습니다.')
    if (req.method === 'DELETE' && draft.lines.length === 1) return fail('LAST_LINE', '마지막 품목은 지울 수 없습니다. 초안을 취소해 주세요.')
    if (draft.edit === '저장 오류') { draft.edit = undefined; return fail('ERP_UNAVAILABLE', '잠시 뒤 다시 시도해 주세요.') }
    if (draft.edit === '저장 없음') { draft.edit = undefined; return fail('NOT_FOUND', '품목을 찾을 수 없습니다.') }
    if (edit[3] && (!itemCode === !unregistered || (candidatesChecked !== undefined && !unregistered))) return fail('VALIDATION_FAILED', '품목코드와 미등록 중 하나만 보내 주세요.')
    // 가짜 품목의 주문 단위는 모두 EA임
    if (manual && (unregistered || line.requestedUom === 'EA' || manual.unit !== 'EA' || !/^\d+\.\d{3}$/.test(manual.quantityPerUnit) || !Number(manual.quantityPerUnit))) return fail('VALIDATION_FAILED', '포장당 수량과 단위를 확인해 주세요.')
    if (unregistered && !candidatesChecked && draft.similar) return fail('ITEM_AMBIGUOUS', 'ERP에 비슷한 품목이 있습니다. 품목을 다시 선택해 주세요.')
    draft.versionNo += 1
    const settle = () => { draft.status = draft.lines.every((l) => l.erpItemCode && l.lineStatus !== 'QTY_HOLD' && !l.missingFields.length && !l.needsReconfirm.length) ? 'CONFIRM_WAIT' : 'ANSWER_WAIT' }
    if (!edit[3]) {
      if (req.method === 'DELETE') draft.lines = draft.lines.filter((l) => l !== line)
      else {
        const recount = 'requestedQty' in change || 'requestedUom' in change
        Object.assign(line, change, { missingFields: line.missingFields.filter((f) => !(f in change)), needsReconfirm: line.needsReconfirm.filter((f) => !(f in change)) })
        // 품목을 다시 골라야 새 수량으로 환산함
        if (recount && line.erpItemCode) Object.assign(line, { lineStatus: 'NEEDS_ANSWER', holdReason: undefined, erpQty: null, erpUom: null, conversionEvidence: undefined, needsReconfirm: [...line.needsReconfirm.filter((f) => f !== 'erpItemCode'), 'erpItemCode'] })
      }
      settle()
      if (draft.edit === '저장 유실') { draft.edit = undefined; return res.destroy() }
      return json(200, { data: { purchaseRequestId: draft.purchaseRequestId, versionNo: draft.versionNo, ...(req.method === 'PATCH' && { line, needsReconfirm: line.needsReconfirm }) } })
    }
    line.needsReconfirm = line.needsReconfirm.filter((f) => f !== 'erpItemCode')
    // 단위가 EA가 아니면 포장당 수량을 받아야 환산함. 주문 수량은 정수만 받음
    const total = Number(line.requestedQty) * Number(manual?.quantityPerUnit ?? 1)
    const holdReason = unregistered ? undefined : line.requestedUom !== 'EA' && !manual ? 'CONVERSION_UNKNOWN' : Number.isInteger(total) ? undefined : 'INEXACT_CONVERSION'
    const converted = !unregistered && !holdReason
    Object.assign(line, {
      erpItemCode: itemCode ?? null, holdReason, lineStatus: unregistered ? 'ITEM_UNREGISTERED' : holdReason ? 'QTY_HOLD' : line.missingFields.length || line.needsReconfirm.length ? 'NEEDS_ANSWER' : 'READY',
      erpQty: converted ? total.toFixed(3) : undefined, erpUom: converted ? 'EA' : undefined,
      conversionEvidence: converted ? { kind: manual ? 'REQUESTER_ANSWER' : 'ERP_PACK', itemCode, fromUnit: line.requestedUom, toUnit: 'EA', conversionFactor: manual?.quantityPerUnit ?? '1.000' } : undefined,
    })
    settle()
    const { erpItemCode, lineStatus, erpQty, erpUom, conversionEvidence } = line
    return json(200, { data: { versionNo: draft.versionNo, line: { erpItemCode, lineStatus, erpQty, erpUom, conversionEvidence, holdReason } } })
  }

  const pr = url.pathname.match(/^\/api\/v1\/purchase-requests\/pr-(\d+)$/)
  if (pr && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (pr[1] === '1033' && (chats.has('line-1033') || openLine('line-1033'))) return json(200, { data: { purchaseRequestId: 'pr-1033', erpPrNo: 'PR-2026-1033', asOf: new Date().toISOString(), lines: [{ purchaseRequestLineId: 'line-1033', lineNo: 1, erpItemCode: 'line-1033', itemName: '육각볼트 M8', onHold: false }] } }) // 견적을 가리키는 알림
    const at = Number(pr[1]) % 1000 // 번호로 찾은 ID는 pr-1002, 할 일 목록의 ID는 pr-2임
    const found = [...summaries.values()][at]
    if (!found) return fail('NOT_FOUND', '구매요청을 찾을 수 없습니다.')
    return json(200, { data: { purchaseRequestId: `pr-${at}`, erpPrNo: `PR-2026-${1000 + at}`, asOf: new Date().toISOString(), lines: linesOf(1000 + at).map((n) => n - 1000).map((i, k) => ({ purchaseRequestLineId: `line-${i}`, lineNo: k + 1, erpItemCode: `VDF-${100 + i}`, itemName: [...summaries.values()][i].items[0].itemName, requestedQty: '100.000', requestedUom: 'EA', stage: k ? null : 'RFQ', evalRunStatus: k ? 'EVALUATING' : 'DONE', onHold: heldAt.has(1000 + i), rfqVendorStatuses: [...rfqOf(1000 + i).made].map(([id, status]) => ({ rfqVendorId: `rv-${1000 + i}-${id}`, vendorId: id, vendorName: nameOf(id), status })) })) } })
  }

  const chat = url.pathname.match(/^\/api\/v1\/chat\/sessions(?:\/([^/]+)(\/messages|\/resume)?)?$/)
  if (chat) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    const [, id, sub] = chat
    if (req.method === 'POST' && req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (req.method === 'POST' && !id) {
      const conversationId = randomUUID()
      chats.set(conversationId, [])
      summaries.set(conversationId, { conversationId, lastActiveAt: new Date().toISOString(), isReadOnly: false, linkStatus: (me.roles as string[]).includes('BUYER') ? 'UNVERIFIED' : 'BEFORE_REGISTRATION', prNos: [], items: [], hasActiveWork: false })
      const { channel } = await readJson(req) as { channel: string }
      return json(200, { data: { conversationId, channel, expiresAt: new Date(Date.now() + 90 * 86400_000).toISOString() } })
    }
    if (!id) {
      if (process.env.MOCK_LIST === 'fail') return fail('ERP_UNAVAILABLE', '가짜 오류입니다.')
      const [code, name, pr] = ['itemCode', 'itemName', 'prNo'].map((k) => url.searchParams.get(k))
      const found = [...summaries.values()].filter((s) => (!name || s.items.some((i) => i.itemName.includes(name))) && (!code || s.items.some((i) => i.itemCode === code)) && (!pr || s.prNos.includes(pr))).sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      const from = Number(url.searchParams.get('cursor') ?? 0)
      const to = from + Number(url.searchParams.get('limit') ?? 10)
      return json(200, { data: found.slice(from, to), meta: { nextCursor: to < found.length ? String(to) : null, partial: process.env.MOCK_LIST === 'partial' } })
    }
    if (id === 'expired') return fail('RETENTION_EXPIRED', '보존 기간이 끝난 대화입니다.')
    const log = id === 'readonly' ? [{ chatMessageId: 'm1', turnId: 't1', role: 'USER' as const, content: '육각볼트 M8 200개가 필요해요', refs: null, createdAt: '2026-12-01T01:00:00Z' }] : chats.get(id) ?? openLine(id)
    if (!log) return fail('NOT_FOUND', '대화를 찾을 수 없습니다.')
    if (req.method === 'POST' && sub === '/resume') {
      if (!paused.delete(id)) return fail('NOT_RESUMABLE', '이어 쓸 수 없는 업무입니다.')
      summaries.get(id)!.isReadOnly = false
      return json(200, { data: { conversationId: id, taskRunId: randomUUID(), stage: 'RECOMMEND' } })
    }
    if (req.method === 'GET' && !sub) {
      const isReadOnly = id === 'readonly' || !!summaries.get(id)?.isReadOnly
      return json(200, { data: { conversationId: id, isReadOnly, readOnlyReason: isReadOnly && !paused.has(id) ? '끝난 업무의 대화라 읽기만 할 수 있습니다.' : null, linkStatus: 'BEFORE_REGISTRATION', messages: log, currentStatus: lineIdsOf(id).map((purchaseRequestLineId) => ({ purchaseRequestLineId, status: 'RECOMMEND', asOf: new Date().toISOString() })), resumable: paused.has(id) } })
    }
    if (req.method === 'POST' && sub) {
      const { clientMessageId, text } = await readJson(req) as { clientMessageId: string; text: string }
      if (!clientMessageId || req.headers['idempotency-key'] !== clientMessageId) return fail('VALIDATION_FAILED', 'Idempotency-Key가 clientMessageId와 다릅니다.')
      if (text.includes('한도')) return fail('USAGE_LIMIT_REACHED', '이 구매요청에서 쓸 수 있는 사용량을 모두 썼습니다.')
      if (text.includes('장애') && (failedOnce = !failedOnce)) { res.writeHead(502); return res.end('<html>') }
      const turnId = answered.get(clientMessageId) ?? randomUUID()
      const say = (role: Message['role'], content: string) => log.push({ chatMessageId: randomUUID(), turnId, role, content, refs: null, createdAt: new Date().toISOString() })
      if (!answered.has(clientMessageId)) say('USER', text)
      answered.set(clientMessageId, turnId)
      const answer = `"${text}"라고 하셨네요. 지금은 가짜 응답이라 실제로 조회하거나 등록하지 않아요.` + (text.includes('긴 답') ? '\n\n화면이 따라 내려가는지 보는 줄이에요.'.repeat(30) : '')
      const event = (type: string, data: unknown) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      event('turn.started', { turnId })
      event('intent', { intentKind: 'GENERAL_QUESTION', toolInvocationAllowed: false })
      await wait(700)
      const result = text.includes('후보 하나') ? 'SINGLE' : text.includes('후보') ? 'MULTIPLE' : text.includes('미등록') ? 'NONE' : text.includes('조회 실패') ? 'LOOKUP_FAILED' : text.includes('권한') ? 'FORBIDDEN' : null
      if (result || /빠진|초안/.test(text)) {
        if (drafts.get(id)?.status === 'CANCELLED') drafts.delete(id)
        const draft: Draft = drafts.get(id) ?? { purchaseRequestId: randomUUID(), versionNo: 0, status: 'ANSWER_WAIT', lines: ['육각볼트 M8', '볼베어링 6204'].map((itemName, i) => ({ purchaseRequestLineId: randomUUID(), lineNo: i + 1, rawText: `${itemName} 200개`, itemName, erpItemCode: null, lineStatus: 'NEEDS_ANSWER', requestedQty: '200.000', requestedUom: 'EA', missingFields: ['requestedDeliveryDate'], needsReconfirm: [], specs: { category: ['볼트'], specList: i ? [{ specName: '내경', unit: 'mm', value: 20 }, { specName: '온도', unit: '℃', minValue: -20, maxValue: 120 }] : [{ specName: '호칭', unit: null, categorical: 'M8' }, { specName: '길이', unit: 'mm', value: 30 }] }, requestedDeliveryDate: null })) }
        drafts.set(id, draft)
        draft.versionNo += 1
        if (text.includes('빠진')) for (const l of draft.lines) l.missingFields = ['requestedQty', 'requestedDeliveryDate']
        if (text.includes('재확인')) { draft.status = 'ANSWER_WAIT'; for (const l of draft.lines) l.needsReconfirm = ['requestedQty', 'requestedUom'].filter((f) => !l.missingFields.includes(f)) }
        if (text.includes('완성')) { draft.status = 'CONFIRM_WAIT'; for (const [i, l] of draft.lines.entries()) Object.assign(l, { erpItemCode: `VDF-80${i + 1}`, lineStatus: 'READY', holdReason: undefined, missingFields: [], needsReconfirm: [], requestedDeliveryDate: '2027-01-15', requestedQty: i ? '10.000' : '200.000', requestedUom: i ? 'BOX' : 'EA', erpQty: '200.000', erpUom: 'EA', conversionEvidence: { kind: 'ERP_PACK', itemCode: `VDF-80${i + 1}`, fromUnit: i ? 'BOX' : 'EA', toUnit: 'EA', conversionFactor: i ? '20.000' : '1.000' } }) }
        if (text.includes('환산')) for (const l of draft.lines) Object.assign(l, { requestedQty: '3.000', requestedUom: 'BOX', erpQty: undefined, erpUom: undefined })
        draft.stale = text.includes('늦은') ? 1 : 0
        draft.broken = text.includes('초안 실패')
        draft.submit = ['등록 지연', '등록 거절', '등록 금지', '등록 차단', '등록 누락', '응답 유실'].find((w) => text.includes(w))
        draft.edit = ['저장 오류', '저장 유실', '저장 없음'].find((w) => text.includes(w))
        draft.cancel = ['취소 오류', '이미 등록', '취소 지연', '취소 유실'].find((w) => text.includes(w))
        event('draft.updated', { purchaseRequestId: draft.purchaseRequestId, versionNo: draft.versionNo })
        draft.conflict = text.includes('충돌')
        draft.similar = /후보|비슷한/.test(text)
        for (const { purchaseRequestLineId, itemName } of draft.lines) {
          if (result) event('item.choice', { purchaseRequestLineId, result, items: result === 'SINGLE' || result === 'MULTIPLE' ? ['SUS304', 'SS400', 'SCM435'].slice(0, result === 'SINGLE' ? 1 : 3).map((spec, i) => ({ itemCode: `VDF-${itemName.slice(-1)}0${i + 1}`, standardName: itemName, spec, orderUnit: 'EA' })) : [] })
        }
      }
      const parts = answer.match(/[\s\S]{1,6}/g)!
      for (const [i, part] of parts.entries()) {
        if (/끊김|답변 유실/.test(text) && i === 4) { if (!text.includes('답변 유실')) say('ASSISTANT', answer); return res.end() }
        event('message.delta', { text: part })
        await wait(40)
      }
      // '되묻기'를 말하면 구매요청 후보를 보여 줌. '두 번'이면 질문이 둘임
      const asks = text.includes('되묻기') ? ['어느 글라스 리프트 핀인가요?', '어느 세라믹 히터인가요?'].slice(0, text.includes('두 번') ? 2 : 1) : []
      for (const [i, ask] of asks.entries()) {
        event('message.delta', { text: `\n\n${ask}` })
        event('target.choice', { candidates: [0, 2, 3].map((n) => ({ purchaseRequestId: `pr-${i * 3 + n}`, erpPrNo: n === 3 ? null : `PR-2026-${1000 + i * 3 + n}`, itemNames: [['글라스 리프트 핀', '세라믹 히터'][i], ...(n ? [] : ['진공 오링'])] })) })
      }
      if (text.includes('용역')) {
        const unknown = text.includes('모름')
        const includedLines = [{ rawText: 'M8 볼트 100개', itemName: '육각볼트 M8', requestedQty: '100.000', requestedUom: 'EA', ...(text.includes('규격') && { specs: { category: ['볼트'], specList: [{ specName: '호칭', unit: null, categorical: 'M8' }] }, missingFields: ['specs', 'requestedDeliveryDate'] }) }, { rawText: '모터 한 대', itemName: '모터', requestedQty: unknown ? null : '1.000', requestedUom: unknown ? null : 'EA' }]
        consents.set(`${id} ${turnId}`, { includedLines, text })
        event('scope.consent.required', { includedLines, excludedServices: ['모터 설치', '설비 점검'] })
      }
      // '보류'나 '재개'를 말하면 버튼을 보여 줌. '전체'와 '두 품목'도 있음
      const n = Number(id.match(/^line-(\d+)$/)?.[1] ?? 1003)
      if (/보류|재개/.test(text)) for (const at of text.includes('두 품목') ? [n, n + 1] : [n]) event('action.suggested', { type: text.includes('재개') ? 'RESUME' : 'HOLD', target: text.includes('전체') ? `pr-${at}` : `line-${at}`, scope: text.includes('전체') ? 'PR' : 'LINE' })
      say('ASSISTANT', [answer, ...asks].join('\n\n'))
      const summary = summaries.get(id)
      if (summary) summary.lastActiveAt = new Date().toISOString()
      event('turn.completed', {})
      return res.end()
    }
  }

  // AI 사용량. line-1003은 첫 조회가 실패, line-1005는 쓰지 않음, line-1009는 볼 수 없음, line-1011은 한도와 비용을 모름, line-1014는 멈춤. line-1013은 목록에서 PR 번호를 찾지 못함
  const metered = url.pathname.match(/^\/api\/v1\/purchase-requests\/pr-(\d+)\/usage$/)
  if (metered && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(300)
    const n = Number(metered[1])
    if (n === 1003 && !viewed.has(metered[0])) { viewed.add(metered[0]); return fail('ERP_UNAVAILABLE', '사용량을 불러오지 못했습니다.') }
    const known = n !== 1011
    const stopped = n === 1014
    return json(200, { data: {
      perModel: n === 1005 ? [] : [
        { modelId: 'model-large', callCount: stopped ? 40 : 12, inputTokens: 48210, outputTokens: 6120, costUsd: known ? '0.2364' : null, limitReachedAt: stopped ? new Date(Date.now() - 3600_000).toISOString() : null },
        { modelId: 'model-small', callCount: 31, inputTokens: 20400, outputTokens: 2980, costUsd: known ? '0.0081' : null, limitReachedAt: null },
      ],
      totalCostUsd: n === 1005 ? '0' : known ? '0.2445' : null,
      limits: known ? { perModel: { 'model-large': { calls: 40, tokens: 200000, costUsd: '2' } }, totalCostUsd: '3' } : null,
      metadataCalls: n === 1005 ? [] : [{ purchaseRequestLineId: `line-${n}`, used: 1, limit: known ? 3 : null }],
      stopped, stopReason: stopped ? 'MODEL_CALL_LIMIT' : null,
    } })
  }

  const recommendation = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/recommendation$/)
  if (recommendation && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(300)
    const n = Number(recommendation[1])
    if (n === 1004) return fail('ERP_UNAVAILABLE', '추천 결과를 불러오지 못했습니다.')
    if (n === 1009) return fail('NOT_FOUND', '품목을 찾을 수 없습니다.')
    const last = digs.get(n)?.at(-1)
    if (last) {
      const digging = last.stopped || clock(n) < last.readyAt
      const now = digging ? { ...runOf(n)!, evalRunId: last.taskRunId, trigger: last.conditions ? 'ADDED_CONDITION' : 'EVIDENCE_REQUEST', status: clock(n) < last.readyAt ? 'COLLECTING' : 'FAILED', criteria: [...runOf(n)!.criteria, ...(last.conditions ?? []).map((c, i) => ({ criterionKey: `B-${i}`, criterionSource: 'BUYER_ADDED', ...c }))], result: null, noneReason: null, exclusions: [], hasMore: false, vendors: [] } : dugOf(n)
      const past = dugOf(n, !digging) // 앞선 실행 가운데 끝난 것 하나
      return json(200, { data: { runs: [now, past?.status === 'DONE' && past.result !== 'LOOKUP_FAILED' && past].filter(Boolean), selectedVendorIds: [...targets.get(n) ?? []], mirrorVersion: 1 } })
    }
    const run = runOf(n)
    const again = { ...runOf(1), evalRunId: 'again', trigger: 'EVIDENCE_REQUEST', status: n === 1006 ? 'COLLECTING' : 'FAILED', result: null, vendors: [] }
    return json(200, { data: { runs: run ? n === 1006 || n === 1012 ? [again, run] : [run] : [], selectedVendorIds: [...targets.get(n) ?? []], mirrorVersion: 1 } })
  }

  // 셋째는 근거를 모으는 중(두 번째 조회부터 끝남), 넷째는 첫 조회가 실패하고 스펙 대조도 마치지 못함. 다섯째는 표와 달리 근거가 비어 있음. 둘째는 평가한 뒤 업체명이 바뀌었고, 업체 표기와 호칭의 업체 값이 남아 있지 않음
  const evidence = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/recommendation\/vendors\/(\d+)$/)
  if (evidence && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(300)
    const v = dugOf(Number(evidence[1]))?.vendors.find((x) => x.vendorId === Number(evidence[2]))
    if (!v || !url.searchParams.get('evalRunId')) return fail('NOT_FOUND', '추천 업체를 찾을 수 없습니다.')
    const first = !viewed.has(evidence[0])
    viewed.add(evidence[0])
    if (v.vendorId === 4 && first) return fail('ERP_UNAVAILABLE', '근거를 불러오지 못했습니다.')
    const judged = v.judgments as Judgment[]
    const base = { evalCandidateId: v.evalCandidateId, vendorNameAtEvaluation: v.vendorId === 2 ? '한빛볼트' : v.vendorName, bizStatus: '계속사업자', bizStatusAsOf: '2026-12-27T18:00:00Z', erpTradingStatus: v.erpTradingStatus, isRefreshing: v.vendorId === 3 && first, itemMatch: { internalName: '육각볼트 M8', ...(v.vendorId !== 2 && { vendorRaw: 'HEX BOLT M8X30 STS304' }) }, pastVsRfq: { past: [], toConfirmByRfq: ['UNIT_PRICE', 'DELIVERY_DATE', 'AVAILABLE_QTY'] } }
    if (v.vendorId === 5) return json(200, { data: { ...base, vendorNameAtEvaluation: undefined, bizStatus: null, bizStatusAsOf: null, itemMatch: null, specMatches: [], judgments: [], unknownItems: [] } })
    const specs = [[{ specName: '호칭', categorical: 'M8' }, 'M8'], [{ specName: '길이', value: 30, unit: 'mm' }, '30mm'], [{ specName: '소재', categorical: 'STS304' }, 'SUS304'], [{ specName: '표면 처리', categorical: '무전해 니켈' }, null]] as const
    return json(200, { data: {
      ...base,
      specMatches: specs.map(([requested, value], i) => {
        const rawValue = v.specMatch === 'PENDING' ? null : value
        return { specName: requested.specName, requested, vendorValue: rawValue && (v.vendorId !== 2 || i) ? { rawValue } : null, result: rawValue ? 'MATCH' : 'UNKNOWN', reviewRequired: !rawValue }
      }),
      judgments: judged.map(({ isRequired: _, ...j }, i) => ({ ...j, reason: j.verdict === 'UNKNOWN' ? '인증서를 찾지 못해 판단하지 않음' : j.verdict === 'UNMET' ? '같은 품목을 납품한 실적이 없음' : '카탈로그의 규격이 요청과 같음', ...(i === 1 && { validUntil: '2027-06-30', appliesTo: { siteRef: '1' } }), evidences: j.verdict === 'UNKNOWN' ? [] : [
        { evidenceId: `e${i}`, sourceUrl: 'https://catalog.example.com/hex-bolt?id=8', locator: '카탈로그 3쪽', capturedAt: '2026-12-20T02:00:00Z' },
        ...(i === 0 ? [{ evidenceId: 'own', locator: '입고 검사 기록', snippet: '육각볼트 M8 200개 합격', referenceDate: '2026-11-03', checkedAt: '2026-12-21T02:00:00Z' }] : []),
      ] })),
      unknownItems: judged.filter((j) => j.verdict === 'UNKNOWN').map((j) => ({ criterionKey: j.criterionKey, reason: j.unknownReason ?? 'NO_RESULT', needed: 'product_certification' })),
    } })
  }

  // 첫째는 등록번호가 둘이라 하나로 정한 값이 없음. 넷째부터는 확인된 것이 없음
  const vendorId = Number(url.pathname.match(/^\/api\/v1\/vendors\/(\d+)$/)?.[1])
  if (vendorId && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    const vendorName = runOf(1002)?.vendors.find((v) => v.vendorId === vendorId)?.vendorName
    if (!vendorName) return fail('NOT_FOUND', '대상을 찾을 수 없습니다.')
    const checkedAt = '2026-12-01T00:00:00.000000Z'
    const item = (n: number, supplyKind: string) => ({ listingItemId: n, rawName: `HEX BOLT M8X${n * 10}`, supplyKind, collectionOrigin: 'BASE', checkedAt, specs: [{ name: '재질', value: 'SUS304' }, { name: '길이', value: `${n * 10}mm` }] })
    const received = { rawName: '육각볼트 M8X30', collectionOrigin: 'TRANSACTION', referenceDate: '2026-11-12', checkedAt, specs: [{ name: '길이', value: 30, unit: 'mm' }] }
    const one = { businessRegNo: `00000010${String(vendorId).padStart(2, '0')}`, bizStatus: vendorId < 4 ? '계속사업자' : null, bizStatusAsOf: vendorId < 4 ? checkedAt : null }
    return json(200, { data: {
      vendorId, vendorName, ...(vendorId !== 1 && { businessRegNo: one.businessRegNo, ...(one.bizStatus && { bizStatus: one.bizStatus, bizStatusAsOf: checkedAt }) }), ...(vendorId < 3 && { erpVendorCode: `V0${vendorId}` }),
      registrations: vendorId === 1 ? [one, { businessRegNo: '0000009001', bizStatus: null, bizStatusAsOf: null }] : [one],
      items: vendorId === 1 ? [...Array.from({ length: 6 }, (_, i) => item(i + 1, 'manufacturer')), received] : vendorId < 4 ? [item(3, 'seller')] : [],
      supplySummaries: vendorId < 3 ? [{ summaryId: `s${vendorId}`, businessNo: one.businessRegNo, itemName: '육각볼트', spec: [{ axis: '호칭', value: 'M8' }], evidence: 'goods_received' }] : [], distributionVersion: 1,
    } })
  }

  // 넷째는 첫 조회가 실패, 다섯째는 사업자등록번호를 정하지 못함
  const trade = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/vendors\/(\d+)\/trade-history$/)
  if (trade && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(700)
    const id = Number(trade[2])
    if (!dugOf(Number(trade[1]))?.vendors.some((v) => v.vendorId === id)) return fail('NOT_FOUND', '업체를 찾을 수 없습니다.')
    if (id === 4 && !viewed.has(trade[0])) {
      viewed.add(trade[0])
      return fail('ERP_UNAVAILABLE', 'ERP 거래 실적을 확인하지 못했습니다.')
    }
    const records = id > 2 ? [] : Array.from({ length: id === 1 ? 7 : 2 }, (_, i) => {
      const date = `2026-${String(i + 3).padStart(2, '0')}-12`
      return i ? { date, itemCode: 'MAT-100110', itemName: '육각볼트 M8X30', qty: `${i * 600}.000`, unitPrice: '85.50', leadTimeDays: 10 + i, appliedAt: date } : { date, itemCode: null, itemName: '미확인', qty: '40.000', unitPrice: null, leadTimeDays: null, appliedAt: date }
    })
    return json(200, { data: { status: id === 5 ? 'LOOKUP_FAILED' : records.length ? 'FOUND' : 'NONE', records } })
  }

  // U-022. 화면이 쓰는 단계, rfq, 종료 사유만 채움. PR-2026-1015는 첫 조회가 실패함
  const line = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)$/)
  if (line && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    await wait(400)
    const n = Number(line[1]) % 1000 + 1000 // 구매요청 상세의 품목 ID는 line-3, 대화의 ID는 line-1003임
    if (n === 1009) return fail('NOT_FOUND', '품목을 찾을 수 없습니다.')
    if (n === 1015 && !lineReads++) return fail('ERP_UNAVAILABLE', '품목 상세를 불러오지 못했습니다.')
    const rfq = rfqOf(n)
    const late = n === 1023 && rfq.made.size > 0 && !rfq.late // 초안을 만든 뒤 첫 조회에는 아직 없음
    if (late) rfq.late = true
    const vendors = [...late ? [] : rfq.made, ...[...targets.get(n) ?? []].map((id): [number, string] => [id, 'SELECTED'])].map(([vendorId, state]) => ({ rfqVendorId: `rv-${n}-${vendorId}`, vendorId, vendorName: nameOf(vendorId), status: state, replyDeadline: deadlineOf(rfq, vendorId), needsBuyerReply: needsReply(n, vendorId), drafts: state === 'SELECTED' ? [] : draftsOf(workOf(n), vendorId) }))
    const moved = vendors.filter((v) => !['SELECTED', 'REMOVED'].includes(v.status))
    const stage = sentOf(n).length && sentOf(n).every((t) => t.status === 'DONE') ? 'ERP_TRANSFER' : latestOf(n).comparisonId ? 'COMPARE' : moved.some((v) => ['REPLIED_NO_QUOTE', 'QUOTE_REVIEW', 'NEGOTIATING', 'QUOTED'].includes(v.status)) ? 'REPLY' : moved.some((v) => v.drafts.some((d) => d.sentAt)) ? 'RFQ' : runOf(n)?.status === 'DONE' ? 'RECOMMEND' : null
    return json(200, { data: { purchaseRequestLineId: `line-${line[1]}`, stage, onHold: heldAt.has(n), ...closed.get(n), rfq: vendors.length ? { rfqId: `rfq-${n}`, conditions: rfq.conditions, replyDeadline: rfq.replyDeadline, status: 'OPEN', vendors } : null, erpTransfers: sentOf(n) } })
  }

  // U-050
  const request = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/rfqs$/)
  if (request && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    await wait(400)
    const n = Number(request[1])
    const rfq = rfqOf(n)
    const key = String(req.headers['idempotency-key'] ?? '')
    const { vendorIds, replyDeadline, conditions } = await readJson(req) as { vendorIds: number[]; replyDeadline: string; conditions?: Rfq['conditions'] }
    const accept = () => json(202, { data: { rfqId: `rfq-${n}`, rfqVendorIds: vendorIds.map((id) => `rv-${n}-${id}`), taskRunId: rfq.taskRunId } })
    if (conditions?.deliveryPlace?.includes('삭제')) closed.set(n, { closedReason: 'LINE_DELETED', closedAt: new Date().toISOString() })
    if (closed.has(n)) return fail('LINE_CLOSED', '끝난 업무입니다.')
    if (rfq.key === key) return accept()
    if (!key || !(new Date(replyDeadline) > new Date())) return fail('VALIDATION_FAILED', '회신 기한은 지금보다 뒤여야 합니다.')
    if (!vendorIds.length) return fail('NO_TARGET_SELECTED', '견적요청 대상 업체가 없습니다.')
    if (vendorIds.some((id) => !targets.get(n)?.has(id)) || conditions?.deliveryPlace?.includes('거절')) return fail('VENDOR_NOT_ELIGIBLE', '선택한 업체가 아닙니다.')
    if (conditions && n === 1002) return fail('RFQ_ALREADY_SENT', '이미 보낸 견적요청의 구매 조건은 바꿀 수 없습니다.')
    rfq.key = key
    rfq.taskRunId = randomUUID()
    rfq.readyAt = clock(n) + 3000
    rfq.ids = vendorIds
    rfq.replyDeadline = replyDeadline
    if (conditions) rfq.conditions = conditions
    rfq.stopped = conditions?.deliveryPlace?.includes('중단')
    console.log(`견적요청 접수 ${n}`)
    return conditions?.deliveryPlace?.includes('유실') ? res.destroy() : accept()
  }

  // U-063. 사유에 '선정'을 쓰면 그사이 업체를 정한 것으로 보고, '유실'을 쓰면 저장한 뒤 첫 응답이 없음
  const decision = url.pathname.match(/^\/api\/v1\/rfqs\/rfq-(\d+)\/deadline-decisions$/)
  if (decision && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    const key = String(req.headers['idempotency-key'] ?? '')
    if (!key) return fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
    const n = Number(decision[1])
    const { action, rfqVendorIds, newDeadlineAt, reason } = await readJson(req) as { action: string; rfqVendorIds: string[]; newDeadlineAt: string; reason: string }
    await wait(700)
    const rfq = rfqOf(n)
    const ids = rfqVendorIds.map((id) => Number(id.split('-')[2]))
    const decided = () => json(200, { data: { rfqId: `rfq-${n}`, vendors: ids.map((id) => ({ rfqVendorId: `rv-${n}-${id}`, status: rfq.made.get(id), replyDeadline: deadlineOf(rfq, id) })) } })
    if (decisions.has(key)) return decided()
    if (closed.has(n)) return fail('LINE_CLOSED', '끝난 업무입니다.')
    if (ids.some((id) => !rfq.made.has(id))) return fail('NOT_FOUND', '대상을 찾을 수 없습니다.')
    if (!reason?.trim()) return fail('REASON_REQUIRED', '사유를 입력해 주세요.')
    if (reason.includes('선정')) return fail('ALREADY_SELECTED', '이미 업체 선정이 끝난 품목행입니다.')
    if (action === 'REVIEW_RECEIVED' && ids.some((id) => new Date(deadlineOf(rfq, id)) > new Date())) return fail('VALIDATION_FAILED', '견적요청을 보내지 않았거나 회신 기한이 지나지 않은 업체가 있습니다.')
    if (action === 'EXTEND') {
      if (ids.some((id) => rfq.made.get(id) === 'ENDED')) return fail('VENDOR_NOT_ELIGIBLE', '견적요청을 보내지 않았거나 끝난 업체가 있습니다.')
      if (!(new Date(newDeadlineAt) > new Date()) || ids.some((id) => new Date(newDeadlineAt) <= new Date(deadlineOf(rfq, id)))) return fail('INVALID_DUE_DATE', '새 회신 기한은 지금과 업체의 기존 기한보다 뒤여야 합니다.')
      for (const id of ids) {
        rfq.deadlines.set(id, new Date(newDeadlineAt).toISOString())
        if (['NO_REPLY', 'REPLY_CHECK_WAIT', 'DEADLINE_DECISION_WAIT'].includes(rfq.made.get(id)!)) rfq.made.set(id, 'REPLY_WAIT')
      }
    }
    decisions.add(key)
    console.log(`회신 마감 결정 ${n} ${action}`)
    return reason.includes('유실') ? res.destroy() : decided()
  }

  if (/^\/api\/v1\/purchase-request(s|-lines)\/[^/]+\/(hold|resume|audit-trail)$/.test(url.pathname)) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    if (req.method !== 'GET' && req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (await answerHold(req, res, url, { json, fail, empNo: me.empNo, closed: (n) => closed.has(n), onHeld })) return
  }
  if (/^\/api\/v1\/(negotiation-targets|draft-versions\/nt-)|\/negotiation-(targets|closure)$/.test(url.pathname)) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    if (req.method !== 'GET' && req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (await answerNego(req, url, { json, fail }, me.empNo, (n) => ({ ...workOf(n), ...latestOf(n), clock: clock(n) }))) return
  }
  if (/^\/api\/v1\/(executions$|mail-|draft-versions\/|rfqs\/|rfq-vendors\/|received-messages(\/|$))/.test(url.pathname)) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    if (req.method !== 'GET' && req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (await answerMail(req, res, url, { json, fail, workOf })) return
    if (await answerReply(req, res, url, { json, fail, nameOf, stateOf: (n, id) => rfqOf(n).made.get(id) })) return
  }

  // U-074
  const reinquiry = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/reinquiries$/)
  if (reinquiry && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    await wait(300)
    const n = Number(reinquiry[1])
    const key = String(req.headers['idempotency-key'] ?? '')
    const { rfqVendorId, missingFields } = await readJson(req) as { rfqVendorId: string; missingFields: string[] }
    const vendorId = Number(rfqVendorId.split('-')[2])
    if (!rfqOf(n).made.has(vendorId)) return fail('NOT_FOUND', '업체를 찾을 수 없습니다.')
    if (closed.has(n)) return fail('LINE_CLOSED', '끝난 업무입니다.')
    if (!key || !missingFields?.length) return fail('VALIDATION_FAILED', '다시 물어볼 견적 항목을 선택해 주세요.')
    const known = askJobs.some((j) => j.key === key)
    const job = askAgain(workOf(n), vendorId, key, missingFields)
    if (typeof job === 'string') return fail(job, '다시 물어볼 수 없습니다.')
    if (!known) console.log(`재문의 접수 ${n} ${rfqVendorId} ${missingFields}`)
    if (!known && missingFields.includes('vendorQuoteNo')) return res.destroy()
    return json(202, { data: { draftId: job.draftId, taskRunId: job.taskRunId } })
  }

  // U-125
  const notices = url.pathname.match(/^\/api\/v1\/rfqs\/rfq-(\d+)\/notice-drafts$/)
  if (notices && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    await wait(300)
    const n = Number(notices[1])
    const key = String(req.headers['idempotency-key'] ?? '')
    const { rfqVendorIds, reason } = await readJson(req) as { rfqVendorIds?: string[]; reason?: string }
    const ids = (rfqVendorIds ?? []).map((id) => Number(id.split('-')[2]))
    if (!ids.length) return fail('NO_TARGET_SELECTED', '통지할 업체를 선택해 주세요.')
    if (!reason?.trim()) return fail('REASON_REQUIRED', '사유를 입력해 주세요.')
    if (!key || !closed.has(n)) return fail('VALIDATION_FAILED', '구매요청이나 품목행이 삭제된 견적요청만 통지할 수 있습니다.')
    if (ids.some((id) => !rfqOf(n).made.has(id))) return fail('VENDOR_NOT_ELIGIBLE', '견적요청을 보내지 않은 업체가 있습니다.')
    const known = askJobs.some((j) => j.key === key)
    const made = writeNotices(workOf(n), ids, key, reason)
    if (typeof made === 'string') return fail(made, '통지 메일을 만들 수 없습니다.')
    if (!known) console.log(`통지 접수 ${n} ${ids}`)
    if (!known && reason.includes('유실')) return res.destroy()
    return json(202, { data: { draftIds: made.map((j) => j.draftId), taskRunId: made[0].taskRunId } })
  }

  // U-043, U-044, U-045
  const asked = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/(evidence-requests|recommendation\/(?:next-page|rerun))$/)
  if (asked && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    await wait(300)
    const n = Number(asked[1])
    const key = String(req.headers['idempotency-key'] ?? '')
    if (!key) return fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
    if (closed.has(n)) return fail('LINE_CLOSED', '끝난 업무입니다.')
    if (asked[2].endsWith('next-page')) {
      if (n !== 1002 || (more.key && more.key !== key)) return fail('VALIDATION_FAILED', '추가로 추천할 업체가 없습니다.', [{ field: 'evalRunId' }])
      if (!more.key) {
        more.key = key
        more.taskRunId = randomUUID()
        more.readyAt = clock(n) + 5000
      }
      return json(202, { data: { taskRunId: more.taskRunId, shownRound: 2 } })
    }
    const { targets = [], conditions, removeCriterionKeys: removes = [] } = await readJson(req) as Partial<Dig> & { removeCriterionKeys?: string[] }
    const again = asked[2] !== 'evidence-requests'
    if (again && (!conditions || !(conditions.length || removes.length) || conditions.some((c) => !c.text || c.text.length > 200) || removes.some((k) => !/^(k4|B)/.test(k)))) return fail('VALIDATION_FAILED', '조건을 확인해 주세요.')
    if (conditions?.some((c) => c.text.includes('한도'))) return fail('USAGE_LIMIT_REACHED', '이 구매요청에서 쓸 수 있는 사용량을 모두 썼습니다.')
    const list = digs.get(n) ?? []
    let i = list.findIndex((d) => d.key === key)
    if (i < 0) {
      if (list.some((d) => clock(n) < d.readyAt)) return fail('RECOMMENDATION_IN_PROGRESS', '추천이 진행 중입니다. 끝난 뒤 다시 요청해 주세요.')
      if (!again && list.filter((d) => !d.conditions).length >= 2) return fail('METADATA_LIMIT_REACHED', '품목행의 근거 수집 횟수를 모두 사용했습니다.')
      i = list.push({ key, taskRunId: randomUUID(), readyAt: clock(n) + 5000, stopped: again ? conditions!.some((c) => c.text.includes('실패')) : targets.length === 1 && targets[0].vendorId === 3, targets, ...(again && { conditions, removes }) }) - 1
      digs.set(n, list)
    }
    return json(202, { data: { taskRunId: list[i].taskRunId, evalRunId: list[i].taskRunId, metadataCallsRemaining: 2 - list.slice(0, i + 1).filter((d) => !d.conditions).length + (again ? 0 : 1) } })
  }

  if (/^\/api\/v1\/(quotes|comparisons|final-reviews|erp-transfers)\/|\/(comparisons|final-reviews|erp-transfers|erp-transfer-targets|erp-transfer-drafts|post-handoff-quotes|latest-quote)$/.test(url.pathname)) {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 볼 수 있습니다.')
    const names = new Map(runOf(1002)!.vendors.map((v) => [v.vendorId, v.vendorName as string]))
    if (await answerQuotes(req, res, url, { json, fail }, (n) => ({ made: rfqOf(n).made, names, closed: closed.has(n) }))) return
  }

  // U-116
  const operation = url.pathname.match(/^\/api\/v1\/operations\/([^/]+)$/)
  if (operation && req.method === 'GET') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    const jobs: [number, { taskRunId?: string; readyAt: number; stopped?: boolean }][] = [...rfqs, [1002, more], ...[...digs].flatMap(([n, list]) => list.map((d): [number, Dig] => [n, d])), ...[...askJobs, ...legalJobs()].map((j): [number, typeof j] => [j.n, j]), ...proposals.map((j): [number, typeof j] => [j.n, j])]
    const [n, job] = jobs.find(([, j]) => j.taskRunId === operation[1]) ?? []
    if (!n || !job) return fail('NOT_FOUND', '작업을 찾을 수 없습니다.')
    return json(200, { data: { operationId: operation[1], kind: 'TASK_RUN', status: clock(n) >= job.readyAt ? job.stopped ? 'FAILED' : 'DONE' : heldAt.has(n) ? 'PENDING' : 'RUNNING', updatedAt: new Date().toISOString() } })
  }

  const choice = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/rfq-target-choices$/)
  const ack = url.pathname.match(/^\/api\/v1\/eval-runs\/run-(\d+)(?:-\d+)?\/fallback-review\/acknowledge$/)
  if ((choice || ack) && req.method === 'POST') {
    if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    if (!(me.roles as string[]).includes('BUYER')) return fail('FORBIDDEN', '구매 담당자만 할 수 있습니다.')
    await wait(300)
    const n = Number((choice ?? ack)![1])
    if (ack) {
      if (!acked.has(n)) acked.set(n, new Date().toISOString())
      return json(200, { data: { evalRunId: `run-${n}`, fallbackAckBy: me.empNo, fallbackAckAt: acked.get(n) } })
    }
    const { vendorId, action, evalCandidateId } = await readJson(req) as { vendorId: number; action: string; evalCandidateId?: string }
    if (closed.has(n)) return fail('LINE_CLOSED', '끝난 업무입니다.')
    const run = dugOf(n)
    if (action === 'SELECTED' && (run?.status !== 'DONE' || !run.vendors.some((v) => v.vendorId === vendorId && v.evalCandidateId === evalCandidateId))) return fail('VENDOR_NOT_ELIGIBLE', '추천 결과에 표시된 업체만 선택할 수 있습니다.')
    if (action === 'SELECTED' && run?.isFallbackModel && !run.fallbackAckAt) return fail('FALLBACK_ACK_REQUIRED', '먼저 재확인해 주세요.')
    // PR-2026-1002의 넷째는 저장 장애
    if (n === 1002 && vendorId === 4) return fail('ERP_UNAVAILABLE', '저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.')
    const chosen = targets.get(n) ?? new Set<number>()
    targets.set(n, chosen)
    const made = rfqOf(n).made.get(vendorId)
    if (action === 'REMOVED' && made && made !== 'DRAFT_APPROVAL_WAIT') return fail('RFQ_ALREADY_SENT', '이미 견적요청을 진행한 업체입니다.')
    if (action === 'REMOVED' && made) {
      closeRfq(workOf(n), vendorId)
      rfqOf(n).made.delete(vendorId)
    }
    if (action === 'REMOVED') chosen.delete(vendorId)
    else if (!made) chosen.add(vendorId)
    return json(200, { data: { rfqVendorId: randomUUID(), selectedVendorIds: [...chosen] } })
  }

  switch (`${req.method} ${url.pathname}`) {
    case 'GET /api/v1/auth/login': {
      const returnTo = url.searchParams.get('returnTo') ?? '/'
      if (!/^\/(?!\/)/.test(returnTo)) return fail('VALIDATION_FAILED', '돌아갈 화면의 주소가 올바르지 않습니다.')
      res.writeHead(302, { Location: returnTo, 'Set-Cookie': ['VENFIT_SESSION=mock; Path=/; HttpOnly; SameSite=Lax', 'XSRF-TOKEN=mock-csrf; Path=/; SameSite=Lax'] })
      return res.end()
    }
    case 'GET /api/v1/me':
      if (process.env.MOCK_ME_ERROR) return fail(process.env.MOCK_ME_ERROR, '가짜 오류입니다.')
      return loggedIn ? json(200, { data: me }) : fail('AUTH_REQUIRED', '로그인이 필요합니다.')
    case 'GET /api/v1/data/mirror/status': {
      if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
      if (!me.roles.length) return fail('FORBIDDEN', '접근 권한이 없습니다.')
      const none = process.env.MOCK_MIRROR === 'none'
      const failed = process.env.MOCK_MIRROR === 'failed'
      const store = (appliedVersion: number) => none ? { appliedVersion: null, appliedAt: null } : { appliedVersion, appliedAt: '2026-12-29T01:00:00Z' }
      return json(200, { data: { distributionVersion: none ? null : 12, dataAsOf: none ? null : '2026-12-28T21:00:00Z', lastSuccessAt: none ? null : '2026-12-29T01:00:00Z', lastAttemptAt: none ? null : '2026-12-29T02:00:00Z', stores: { aurora: store(12), neo4j: store(failed ? 11 : 12), elasticsearch: store(12) }, ...(failed && { lastError: 'neo4j 적용 실패', failedSide: 'LOCAL' }) } })
    }
    case 'POST /api/v1/auth/logout':
      if (!loggedIn) return fail('AUTH_REQUIRED', '로그인이 필요합니다.')
      if (req.headers['x-xsrf-token'] !== 'mock-csrf') return fail('FORBIDDEN', '요청을 확인하지 못했습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.')
      res.writeHead(204, { 'Set-Cookie': ['VENFIT_SESSION=; Path=/; Max-Age=0', 'XSRF-TOKEN=; Path=/; Max-Age=0'] })
      return res.end()
    default:
      return fail('NOT_FOUND', '찾을 수 없습니다.')
  }
}).listen(Number(process.env.PORT ?? 8080), 'localhost')
