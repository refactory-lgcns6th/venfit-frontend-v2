// 업무 보류와 재개의 가짜 응답(U-121~U-124, U-023). 품목과 구매요청을 같은 번호로 가리키고, 두 구매요청만 품목이 둘임
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { worksOf } from './audit.ts'

type Kind = 'HOLD' | 'RESUME'
type Record = { n: number; line: boolean; kind: Kind; createdAt: string; actor: string; reason: string }
const records: Record[] = [1019, 1031].map((n) => ({ n, line: true, kind: 'HOLD', createdAt: new Date().toISOString(), actor: 'E2001', reason: '예산 확인' })) // 최신순
const results = new Map<string, { body: string; data: unknown }>() // Idempotency-Key → 처음 결과
const held = (n: number, line: boolean) => records.find((r) => r.n === n && r.line === line)?.kind === 'HOLD'
export const linesOf = (n: number) => n === 1003 ? [1003, 1004] : n === 1002 ? [1002, 1012] : [n]
const stopped = (n: number) => held(n, true) || [n, n - 1, n - 10].some((pr) => linesOf(pr).includes(n) && held(pr, false))
export const reasonOf = (n: number) => records.find((r) => r.n === n && r.kind === 'HOLD' && held(n, r.line))?.reason ?? null

type Tools = { json: (code: number, body: unknown) => void; fail: (code: string, message: string) => void; empNo: string; closed: (n: number) => boolean; onHeld: (n: number, held: boolean) => void }

// 이 파일이 답할 요청이면 true. 로그인과 역할, CSRF는 부르는 쪽에서 확인함
export async function answerHold(req: IncomingMessage, _res: ServerResponse, url: URL, { json, fail, empNo, closed, onHeld }: Tools) {
  const path = url.pathname.replace('/api/v1', '')
  const trail = path.match(/^\/purchase-requests\/pr-(\d+)\/audit-trail$/)
  if (trail && req.method === 'GET') {
    await wait(300)
    const n = Number(trail[1]) % 1000 + 1000
    const asked = url.searchParams.get('purchaseRequestLineId') ?? `line-${n}`
    const at = Number(asked.slice(5)) % 1000 + 1000
    const holds = records.filter((r) => r.n === (r.line ? at : n) && r.kind === (url.searchParams.get('kind') ?? r.kind)).map(({ line, kind, createdAt, actor, reason }) => ({ createdAt, ...(line && { purchaseRequestLineId: asked }), kind, actorKind: 'USER', actor, targetType: line ? 'PURCHASE_REQUEST_LINE' : 'PURCHASE_REQUEST', targetId: line ? `line-${n}` : `pr-${n}`, detail: { reason } }))
    return json(200, url.searchParams.has('kind') ? { data: holds, meta: { nextCursor: null, partial: false } } : worksOf(n, holds, url.searchParams.get('cursor'))), true
  }
  const act = path.match(/^\/(purchase-requests\/pr|purchase-request-lines\/line)-(\d+)\/(hold|resume)$/)
  if (!act || req.method !== 'POST') return false
  await wait(300)
  const { reason } = await readJson(req) as { reason?: string }
  const key = req.headers['idempotency-key'] as string | undefined
  if (!key) return fail('VALIDATION_FAILED', 'Idempotency-Key가 없습니다.'), true
  if (!reason?.trim()) return fail('REASON_REQUIRED', '사유를 입력해 주세요.'), true
  const before = results.get(key)
  if (before) return before.body === path + reason ? json(200, { data: before.data }) : fail('IDEMPOTENCY_CONFLICT', '같은 요청 키로 다른 보류나 재개를 요청했습니다.'), true
  const n = Number(act[2]) % 1000 + 1000
  const line = act[1].endsWith('line')
  const kind = act[3].toUpperCase() as Kind
  if (closed(n)) return kind === 'HOLD' ? fail('LINE_CLOSED', '끝났거나 삭제된 업무라 보류할 수 없습니다.') : fail('NOT_RESUMABLE', '끝났거나 삭제된 업무라 재개할 수 없습니다.'), true
  if (kind === 'RESUME' && !held(n, line)) return fail('NOT_RESUMABLE', '보류 중인 업무가 아닙니다.'), true
  const createdAt = new Date().toISOString()
  records.unshift({ n, line, kind, createdAt, actor: empNo, reason })
  for (const at of line ? [n] : linesOf(n)) onHeld(at, stopped(at))
  const data = { purchaseRequestId: `pr-${n}`, ...(line && { purchaseRequestLineId: `line-${n}` }), kind, scope: line ? 'LINE' : 'PR', createdAt, ...(kind === 'RESUME' && { reapprovalDraftIds: n === 1031 ? ['d-1'] : [] }) }
  results.set(key, { body: path + reason, data })
  console.log(`${kind} ${path} ${reason}`)
  return json(200, { data }), true
}
