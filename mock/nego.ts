import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { askJobs, closeNego, negoSending, writeNego, type Work as MailWork } from './mail.ts'

// 협상 목표. 제안은 4초 뒤에 나옴. 1번 업체는 납기를 제안하지 못하고 2번 업체는 대체 모델이 제안함
type Goal = Record<string, any>
type Job = { n: number; key: string; taskRunId: string; readyAt: number; ids: string[]; done?: true }
export const proposals: Job[] = []
const goals = new Map<string, Goal[]>()
const addGoal = (rv: string, more: Goal) => {
  const made = goals.get(rv) ?? []
  for (const g of made) g.status = 'SUPERSEDED'
  const last = { proposed: {}, edited: null, basis: [], isFallbackModel: false, ...made[0], fallbackAckAt: null, approvedBy: null, approvedAt: null, ...more } as Goal
  const missingInputs = [!last.targetAmount && 'targetAmount', ...(!last.targetDeliveryDate && !last.targetLeadDays ? ['targetDeliveryDate', 'targetLeadDays'] : [])].filter(Boolean)
  const versionNo = made.length + 1
  goals.set(rv, [{ ...last, draftId: `nd-${rv}`, draftVersionId: `nt-${rv}-${versionNo}`, versionNo, payloadHash: `hash-${rv}-${versionNo}`, missingInputs, status: missingInputs.length ? 'CONDITION_WAIT' : 'APPROVAL_WAIT' }, ...made])
  return { draftVersionId: `nt-${rv}-${versionNo}`, versionNo }
}

type Reply = { json: (status: number, body: unknown) => unknown; fail: (code: string, message: string) => unknown }
type Work = MailWork & { selected: boolean; comparisonId?: string; clock: number }

// U-075, U-076, U-077, U-078, U-081, U-126, U-136
export async function answerNego(req: IncomingMessage, url: URL, { json, fail }: Reply, empNo: string, workOf: (n: number) => Work) {
  const hit = url.pathname.match(/^\/api\/v1\/(?:purchase-request-lines\/line-(\d+)\/negotiation-targets|rfq-vendors\/(rv-\d+-\d+)\/(negotiation-targets|negotiation-closure)|(?:negotiation-targets|draft-versions)\/nt-(rv-\d+-\d+)-(\d+)\/(approve|drafts|fallback-review\/acknowledge))$/)
  if (!hit) return false
  await wait(400)
  const rv = hit[2] ?? hit[4]
  const n = Number(hit[1] ?? rv!.split('-')[1])
  const work = workOf(n)
  const { made, nameOf, closed, selected, comparisonId, clock } = work
  const idOf = (rv: string) => Number(rv.split('-')[2])
  for (const job of proposals) {
    if (job.n !== n || job.done || clock < job.readyAt) continue
    job.done = true
    for (const rv of job.ids) {
      if (made.get(idOf(rv)) !== 'NEGOTIATING' || goals.get(rv)![0].edited) continue
      const proposed = { targetAmount: '171000.00', targetDeliveryDate: idOf(rv) === 2 ? '2027-02-08' : null, targetLeadDays: null }
      addGoal(rv, { ...proposed, proposed, isFallbackModel: idOf(rv) === 2, basis: [{ type: 'MIN_QUOTE', value: '176000.00', source: 'QUOTE_COMPARISON/cmp' }, { type: 'AVG_QUOTE', value: '179000.00', source: 'QUOTE_COMPARISON/cmp' }, { type: 'PAST_PRICE', value: '1750.00', source: 'ERP_TRANSACTION' }, { type: 'LEAD_TIME', value: '2027-02-12', source: 'QUOTE_COMPARISON/cmp' }] })
    }
  }
  const body = req.method === 'POST' ? await readJson(req) as Record<string, any> : {}
  const done = (data: unknown, status = 200) => (json(status, { data }), true)
  const no = (code: string, message: string) => (fail(code, message), true)
  if (rv && !made.has(idOf(rv))) return no('NOT_FOUND', '대상을 찾을 수 없습니다.')
  if (req.method === 'GET') return rv ? done({ rfqVendorId: rv, vendorName: nameOf(idOf(rv)), versions: goals.get(rv) ?? [] }) : false

  const before = hit[1] && proposals.find((j) => j.key === req.headers['idempotency-key'])
  if (before) return done({ taskRunId: before.taskRunId }, 202)
  const wrote = hit[6] === 'drafts' && askJobs.find((j) => j.key === req.headers['idempotency-key'])
  if (wrote) return done({ draftId: wrote.draftId, taskRunId: wrote.taskRunId }, 202)
  if (closed) return no('LINE_CLOSED', '끝난 업무입니다.')
  if (selected) return no('ALREADY_SELECTED', '이미 업체 선정이 끝난 품목행입니다.')
  if (hit[1]) {
    const ids = body.rfqVendorIds as string[]
    if (!req.headers['idempotency-key']) return no('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
    if (ids.some((rv) => !['QUOTED', 'NEGOTIATING'].includes(made.get(idOf(rv)) ?? ''))) return no('NO_VALID_QUOTE', '최신 유효 견적이 없는 업체가 있습니다.')
    if (comparisonId !== body.quoteComparisonId) return no('REVIEW_VERSION_STALE', '최신 비교표가 아닙니다. 비교표를 다시 확인해 주세요.')
    for (const rv of ids) {
      if (made.get(idOf(rv)) === 'NEGOTIATING') continue
      made.set(idOf(rv), 'NEGOTIATING')
      addGoal(rv, { targetAmount: null, targetDeliveryDate: null, targetLeadDays: null, proposed: {}, edited: null, basis: [], isFallbackModel: false })
    }
    const job = { n, key: String(req.headers['idempotency-key']), taskRunId: randomUUID(), readyAt: clock + 4000, ids }
    proposals.push(job)
    return done({ taskRunId: job.taskRunId }, 202)
  }
  const now = goals.get(rv!)?.[0]
  if (hit[6] === 'drafts') {
    if (!now || made.get(idOf(rv!)) !== 'NEGOTIATING' || now.status !== 'DONE' || now.versionNo !== Number(hit[5])) return no('TARGET_NOT_APPROVED', '승인된 최신 협상 목표가 아닙니다.')
    const job = writeNego(work, idOf(rv!), String(req.headers['idempotency-key']))
    if (typeof job === 'string') return no(job, '협상 메일을 만들 수 없습니다.')
    console.log(`협상 메일 접수 ${rv}`)
    return done({ draftId: job.draftId, taskRunId: job.taskRunId }, 202)
  }
  if (hit[3] === 'negotiation-closure') {
    if (!body.endReason?.trim()) return no('REASON_REQUIRED', '협상을 끝내는 사유를 입력해 주세요.')
    if (!now) return no('VENDOR_NOT_ELIGIBLE', '협상 중인 업체가 아닙니다.')
    if (negoSending(n, idOf(rv!))) return no('SEND_IN_PROGRESS', '보내는 중이거나 결과를 확인하고 있는 메일이 있습니다.')
    made.set(idOf(rv!), 'QUOTED')
    closeNego(n, idOf(rv!))
    if (now.status !== 'DONE') now.status = 'CLOSED'
    return done({ rfqVendorId: rv, negoClosedAt: new Date().toISOString(), negoClosedBy: empNo })
  }
  if (!now || made.get(idOf(rv!)) !== 'NEGOTIATING' || now.draftVersionId !== (body.baseDraftVersionId ?? `nt-${rv}-${hit[5]}`)) return no('SUPERSEDED', '목표가 바뀌었거나 협상이 끝났습니다. 다시 확인해 주세요.')
  if (hit[3]) {
    if (negoSending(n, idOf(rv!))) return no('SEND_IN_PROGRESS', '보내는 중이거나 결과를 확인하고 있는 협상 메일이 있습니다.')
    closeNego(n, idOf(rv!), 'SUPERSEDED')
    const { targetAmount, targetDeliveryDate, targetLeadDays } = body
    const fresh = { ...(targetAmount && { targetAmount: `${targetAmount}.00` }), ...(targetDeliveryDate && { targetDeliveryDate }), ...(targetLeadDays && { targetLeadDays }) }
    return done(addGoal(rv!, { ...fresh, edited: { ...now.edited, ...fresh, editedBy: empNo } }))
  }
  if (hit[6] === 'approve') {
    if (now.missingInputs.length) return no('VALIDATION_FAILED', '목표 금액과 납기를 입력해 주세요.')
    if (now.isFallbackModel && !now.fallbackAckAt) return no('FALLBACK_ACK_REQUIRED', '대체 모델이 제안한 목표입니다. 먼저 재확인해 주세요.')
    Object.assign(now, { status: 'DONE', approvedBy: empNo, approvedAt: now.approvedAt ?? new Date().toISOString() })
    return done({ draftVersionId: now.draftVersionId, approvalId: randomUUID(), decision: 'APPROVED', decidedAt: now.approvedAt })
  }
  now.fallbackAckAt ??= new Date().toISOString()
  return done({ draftVersionId: now.draftVersionId, fallbackAckBy: empNo, fallbackAckAt: now.fallbackAckAt })
}
