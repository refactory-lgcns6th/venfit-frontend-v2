import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cancelDraft, caughtUp, closedFrom, missingFrom, standingOf, statusNow, submissionOf, submitDraft } from './submit.ts'

const { fetch } = globalThis
afterEach(() => { globalThis.fetch = fetch })

// 순서대로 응답하고 보낸 요청을 남김. 'lost'는 응답을 못 받은 것
function server(...replies: ([number, unknown] | 'lost')[]) {
  const sent: string[] = []
  Object.assign(globalThis, { document: { cookie: '' } })
  globalThis.fetch = async (url, init) => {
    sent.push(`${init!.method} ${String(url).split('/').at(-1)}`)
    const reply = replies.shift()!
    if (reply === 'lost') throw new TypeError('network')
    return new Response(JSON.stringify(reply[1]), { status: reply[0] })
  }
  return sent
}
const ok = (data: unknown): [number, unknown] => [200, { data }]
const no = (status: number, code: string): [number, unknown] => [status, { error: { code, message: code } }]

test('등록 요청의 응답을 못 받아도 다시 보내지 않고 결과를 확인함', async () => {
  const sent = server('lost', ok({ status: 'SUBMITTING' }), ok({ status: 'REGISTERED', erpPrNo: 'PR-1' }))
  assert.equal((await submitDraft('p', 3, 'k', 0)).now?.erpPrNo, 'PR-1')
  assert.deepEqual(sent, ['POST submit', 'GET submission', 'GET submission'])
})

test('결과도 확인하지 못하면 등록되지 않았다고 하지 않음', async () => {
  server('lost', 'lost')
  assert.equal((await submitDraft('p', 3, 'k', 0)).now?.status, 'RESULT_WAIT')
})

test('등록한 적이 없으면 처음 오류를 알려 줌', async () => {
  server(no(409, 'VERSION_MISMATCH'), no(404, 'NOT_FOUND'))
  const { failed, now } = await submitDraft('p', 3, 'k', 0)
  assert.equal(failed?.code, 'VERSION_MISMATCH')
  assert.equal(now, undefined)
})

test('등록 중이면 정한 횟수까지만 확인하고, 로그인이 끝났으면 알림', async () => {
  const sent = server(...Array(6).fill(ok({ status: 'SUBMITTING' })))
  assert.equal((await submissionOf('p', 0))?.status, 'SUBMITTING')
  assert.equal(sent.length, 6)
  server(no(401, 'AUTH_REQUIRED'))
  await assert.rejects(submitDraft('p', 3, 'k', 0), { code: 'AUTH_REQUIRED' })
  server('lost', no(401, 'AUTH_REQUIRED')) // 결과를 확인하는 중에 끝남
  await assert.rejects(submitDraft('p', 3, 'k', 0), { code: 'AUTH_REQUIRED' })
})

test('권한이 없으면 등록 기록이 없어도 거절로 봄. 이미 등록된 것은 바꾸지 않음', async () => {
  server(no(403, 'ERP_FORBIDDEN'), no(404, 'NOT_FOUND'))
  assert.deepEqual((await submitDraft('p', 3, 'k', 0)).now, { status: 'CORRECTION_WAIT', rejectReason: '지금 ERP 계정에는 등록 권한이 없어요.' })
  server(no(403, 'ERP_FORBIDDEN'), ok({ status: 'REGISTERED' }))
  assert.equal((await submitDraft('p', 3, 'k', 0)).now?.status, 'REGISTERED')
})

test('다른 창에서 바꾼 내용이 조회될 때까지 옛 초안을 최신으로 보지 않음', () => {
  const draft = (versionNo: number, status: string) => ({ purchaseRequestId: 'p', versionNo, status, lines: [] })
  const shown = draft(1, 'CONFIRM_WAIT')
  assert.equal(caughtUp(shown, shown), false)
  assert.equal(caughtUp(draft(2, 'CONFIRM_WAIT'), shown), true)
  assert.equal(caughtUp(draft(1, 'DELETED'), shown), true)
  assert.equal(caughtUp(draft(2, 'CONFIRM_WAIT'), shown, { status: 'REGISTERED' }), false)
  assert.equal(caughtUp(draft(2, 'REGISTERED'), shown, { status: 'REGISTERED' }), true)
  assert.equal(caughtUp(draft(1, 'CORRECTION_WAIT'), draft(1, 'CORRECTION_WAIT'), { status: 'CORRECTION_WAIT' }), true)
})

test('고칠 수 없다는 답을 받으면 바뀐 초안을 기다리되, 정정 대기는 그대로여도 받아들임', () => {
  const at = (status: string) => ({ purchaseRequestId: 'p', versionNo: 1, status, lines: [] })
  assert.equal(closedFrom(at('CONFIRM_WAIT'))!(at('CONFIRM_WAIT')), false)
  assert.equal(closedFrom(at('CONFIRM_WAIT'))!(at('CANCELLED')), true)
  assert.equal(closedFrom(at('CORRECTION_WAIT')), undefined)
})

test('품목을 찾을 수 없다는 답을 받으면 바뀐 초안을 기다리되, 세 번 읽어도 그대로면 받아들임', () => {
  const at = (versionNo: number) => ({ purchaseRequestId: 'p', versionNo, status: 'CONFIRM_WAIT', lines: [] })
  const same = missingFrom(at(1))
  assert.deepEqual([same(at(1)), same(at(1)), same(at(1)), same(at(1))], [false, false, true, true])
  assert.equal(missingFrom(at(1))(at(2)), true)
})

test('거절된 뒤 다른 창에서 등록하거나 취소하면 앞선 거절을 버림', () => {
  const now = (status: string) => { const { state, known, open } = standingOf({ purchaseRequestId: 'p', versionNo: 1, status, lines: [] }, false, { status: 'CORRECTION_WAIT', versionNo: 1 }); return [state, !!known, open] }
  assert.deepEqual(now('CONFIRM_WAIT'), ['CORRECTION_WAIT', true, true]) // 방금 거절돼 초안을 아직 다시 읽지 않음
  for (const status of ['REGISTERED', 'CANCELLED', 'DELETED', 'RESULT_WAIT']) assert.deepEqual(now(status), [status, false, false])
})

test('누른 뒤 초안이 바뀌었으면 등록 버튼과 함께 항상 알림', () => {
  const draft = (versionNo: number, status = 'CONFIRM_WAIT') => ({ purchaseRequestId: 'p', versionNo, status, lines: [] })
  const seen = (...args: Parameters<typeof standingOf>) => { const { canSubmit, changed } = standingOf(...args); return [canSubmit, changed] }
  assert.deepEqual(seen(draft(1), false), [true, false])
  assert.deepEqual(seen(draft(1), false, undefined, 1), [true, false])
  assert.deepEqual(seen(draft(2), false, undefined, 1), [true, true])
  assert.deepEqual(seen(draft(2), false, { status: 'CORRECTION_WAIT', versionNo: 2 }, 1), [true, true])
  // 등록 버튼이 없으면 알릴 것도 없음
  assert.deepEqual(seen(draft(2), true, undefined, 1), [false, false])
  assert.deepEqual(seen(draft(2), false, { status: 'RESULT_WAIT', versionNo: 2 }, 1), [false, false])
  assert.deepEqual(seen(draft(2), false, { status: 'REGISTERED', versionNo: 1 }, 1), [false, false])
  assert.deepEqual(seen(draft(2), false, { status: 'CORRECTION_WAIT', versionNo: 2, failed: { code: 'ERP_FORBIDDEN', message: '' } as never }, 1), [false, false])
})

test('취소됐다는 응답이 없으면 취소했다고 하지 않음', async () => {
  server(ok({ status: 'CANCELLED' }))
  assert.equal((await cancelDraft('p', 0)).now?.status, 'CANCELLED')
  server('lost', no(404, 'NOT_FOUND'))
  assert.equal((await cancelDraft('p', 0)).failed?.code, 'NETWORK')
  server('lost', 'lost')
  assert.equal((await cancelDraft('p', 0)).failed?.code, 'NETWORK')
  server(ok({ status: 'RESULT_WAIT', executionId: 'e' }), 'lost')
  assert.equal((await cancelDraft('p', 0)).now?.status, 'RESULT_WAIT')
})

test('취소 응답을 못 받았거나 이미 등록됐으면 확인한 결과를 알려 줌', async () => {
  server('lost', ok({ status: 'CANCELLED' }))
  assert.equal((await cancelDraft('p', 0)).now?.status, 'CANCELLED')
  server(no(409, 'ALREADY_REGISTERED'), ok({ status: 'REGISTERED', erpPrNo: 'PR-1' }))
  assert.equal((await cancelDraft('p', 0)).now?.erpPrNo, 'PR-1')
})

test('이미 등록됐다는데 결과를 못 읽으면 취소하지 못했다고 하지 않고 결과를 모른다고 함', async () => {
  server(no(409, 'ALREADY_REGISTERED'), 'lost')
  const { failed, now } = await cancelDraft('p', 0)
  assert.deepEqual([failed?.code, now?.status], ['ALREADY_REGISTERED', 'RESULT_WAIT'])
})

test('초안의 버전이 바뀌면 앞선 결과를 버리되 끝난 결과는 남김', () => {
  const known = (status: string, now = status) => !!standingOf({ purchaseRequestId: 'p', versionNo: 2, status: now, lines: [] }, false, { status, versionNo: 1 }).known
  assert.deepEqual([known('CORRECTION_WAIT'), known('RESULT_WAIT'), known('REGISTERED', 'CONFIRM_WAIT')], [false, false, true])
})

test('등록을 누른 뒤의 상태는 끝난 상태이거나 같은 버전일 때만 씀', () => {
  const at = (status: string, versionNo: number) => ({ status, versionNo })
  assert.equal(statusNow(at('CONFIRM_WAIT', 1), at('REGISTERED', 1)), 'REGISTERED')
  assert.equal(statusNow(at('REGISTERED', 1), at('RESULT_WAIT', 1)), 'REGISTERED')
  assert.equal(statusNow(at('CONFIRM_WAIT', 1), at('RESULT_WAIT', 1)), 'RESULT_WAIT')
  assert.equal(statusNow(at('CONFIRM_WAIT', 2), at('RESULT_WAIT', 1)), 'CONFIRM_WAIT')
  assert.equal(statusNow(at('RESULT_WAIT', 1), at('CORRECTION_WAIT', 1)), 'RESULT_WAIT')
  assert.equal(statusNow(undefined, at('CANCELLED', 1)), 'CANCELLED')
  assert.equal(statusNow(at('CONFIRM_WAIT', 1)), 'CONFIRM_WAIT')
})
