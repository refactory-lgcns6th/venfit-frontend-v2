import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyHold, busy, doneOf, heldBy, hideShown, holdsEnded, isHold, jobFor, jobOf, lastJob, ownRecord, pathOf, pressable, readHolds, resumeOf, settleHold, watchHolds, type HoldAction, type HoldRecord } from './hold.ts'

const record = (kind: string, minute: number, purchaseRequestLineId?: string): HoldRecord => ({ kind, purchaseRequestLineId, createdAt: `2027-01-02T01:0${minute}:00Z`, actorKind: 'USER', actor: 'E2001', detail: { reason: `사유 ${minute}` } })

test('범위에 따라 품목과 구매요청 API를 나눠 부름', () => {
  assert.equal(pathOf({ target: 'a/1', scope: 'LINE' }, 'HOLD'), '/purchase-request-lines/a%2F1/hold')
  assert.equal(pathOf({ target: 'p', scope: 'PR' }, 'RESUME'), '/purchase-requests/p/resume')
})

test('범위나 대상을 모르면 버튼을 만들지 않음', () => {
  assert.equal(isHold({ type: 'HOLD', target: 'a', scope: 'PR' }), true)
  assert.equal(isHold({ type: 'HOLD', target: 'a' }), false)
  assert.equal(isHold({ type: 'HOLD', target: { id: 'a' }, scope: 'LINE' }), false)
  assert.equal(isHold({ type: 'SUBMIT', target: 'a', scope: 'PR' }), false)
})

test('한 답변에 다른 품목이 둘 이상이면 품목 버튼을 만들지 않음', () => {
  const a: HoldAction = { type: 'HOLD', target: 'a', scope: 'LINE' }
  const pr: HoldAction = { type: 'HOLD', target: 'p', scope: 'PR' }
  assert.deepEqual(pressable([a, pr]), [a, pr])
  assert.deepEqual(pressable([a, { ...a, target: 'b' }, pr]), [pr])
})

test('품목과 구매요청 전체의 보류를 따로 봄', () => {
  const records = [record('HOLD', 1, 'a'), record('HOLD', 2), record('RESUME', 3)]
  assert.equal(heldBy(records, 'a')?.detail?.reason, '사유 1')
  assert.equal(heldBy(records), undefined)
  assert.equal(heldBy([]), undefined)
})

test('늦은 조회보다 방금 처리한 결과가 먼저이고, 그 뒤의 기록이 오면 그 기록을 따름', () => {
  assert.equal(heldBy([record('HOLD', 1, 'a')], 'a', record('RESUME', 2, 'a')), undefined)
  assert.equal(heldBy([], 'a', record('HOLD', 2, 'a'))?.detail?.reason, '사유 2')
  assert.equal(heldBy([record('RESUME', 3, 'a')], 'a', record('HOLD', 2, 'a')), undefined)
})

test('재개한 뒤 다시 승인할 건이 있으면 알림', () => {
  assert.equal(doneOf({ type: 'HOLD', target: 'a', scope: 'LINE' }), '이 품목을 보류했어요.')
  assert.equal(doneOf({ type: 'RESUME', target: 'p', scope: 'PR' }, 2), '구매요청 전체를 재개했어요. 그사이 내용이 바뀐 2건은 다시 승인해야 진행돼요.')
})

test('보류와 재개 기록을 끝까지 읽고, 일부만 오면 알 수 없다고 봄', async (t) => {
  const asked: string[] = []
  let partial = false
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url)
    const kind = url.includes('kind=HOLD') ? 'HOLD' : 'RESUME'
    return Response.json({ data: [record(kind, url.includes('cursor') ? 1 : 2)], meta: { nextCursor: kind === 'HOLD' && !url.includes('cursor') ? '2' : null, partial } })
  })
  const read = () => readHolds('p', 'a', new AbortController().signal)
  assert.deepEqual((await read()).map((r) => r.kind), ['HOLD', 'HOLD', 'RESUME'])
  assert.ok(asked.every((url) => url.includes('/purchase-requests/p/audit-trail?purchaseRequestLineId=a&')))
  partial = true
  await assert.rejects(read(), { code: 'UNKNOWN' })
})

const store = new Map<string, string>()
Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }, document: { cookie: '' } })
const lost = () => Response.json({ error: { code: 'UNKNOWN', message: '' } }, { status: 504 })
const ok = (data: object) => Response.json({ data: { createdAt: '2027-01-02T01:00:00Z', ...data } })
const refuse = (status: number, code: string) => Response.json({ error: { code, message: `${code} 안내` } }, { status })
type Sent = { reason: string; key: string }
const serve = (t: { mock: typeof import('node:test').mock }, answers: (() => Response)[]) => {
  const sent: Sent[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, { body, headers }: { body: string; headers: HeadersInit }) => {
    sent.push({ ...JSON.parse(body), key: new Headers(headers).get('Idempotency-Key') })
    return answers.shift()!()
  })
  return sent
}

test('결과를 모르면 사유를 고쳐 눌러도 처음 사유와 키로 다시 보냄', async (t) => {
  const a: HoldAction = { type: 'HOLD', target: 'lost', scope: 'LINE' }
  const sent = serve(t, [lost, () => refuse(503, 'ERP_UNAVAILABLE'), () => ok({})])
  await applyHold('E1', a, ' 예산 ', () => {})
  assert.equal(jobOf(a)?.state, 'unsure')
  await applyHold('E1', a, '다른 사유', () => {})
  assert.equal(jobOf(a)?.state, 'unsure') // 두 번째가 거절돼도 첫 번째는 처리됐을 수 있음
  await applyHold('E1', a, '다른 사유', () => {})
  assert.equal(jobOf(a)?.text, '이 품목을 보류했어요.')
  assert.equal(ownRecord(a)?.detail?.reason, '예산')
  assert.equal(new Set(sent.map((s) => s.key)).size, 1)
  assert.deepEqual([...new Set(sent.map((s) => s.reason))], ['예산'])
})

test('거절되면 새 키로 보내고, 누른 화면이 없어도 결과가 남음', async (t) => {
  const a: HoldAction = { type: 'RESUME', target: 'p', scope: 'PR' }
  const sent = serve(t, [() => refuse(403, 'FORBIDDEN'), () => ok({ reapprovalDraftIds: ['d'] })])
  const before = holdsEnded()
  const first = applyHold('E1', a, '끝', () => {})
  assert.equal(busy(a), true)
  await applyHold('E1', { ...a, type: 'HOLD' }, '겹침', () => {}) // 처리하는 동안 보내지 않음
  await first
  assert.equal(lastJob(a)?.state, 'failed')
  await applyHold('E1', a, '끝', () => {})
  assert.match(lastJob(a)!.text!, /1건은 다시 승인/)
  assert.equal(holdsEnded(), before + 2)
  assert.equal(sent.length, 2)
  assert.notEqual(sent[0].key, sent[1].key)
  hideShown()
  assert.ok(lastJob(a)) // 아직 보이지 않은 결과는 패널을 다시 열어도 남음
  lastJob(a)!.shown = true
  hideShown()
  assert.equal(lastJob(a), undefined)
})

test('결과를 모르던 일은 조회에서 확인되면 끝냄', async (t) => {
  const a: HoldAction = { type: 'RESUME', target: 'settle', scope: 'LINE' }
  serve(t, [lost])
  await applyHold('E1', a, '끝', () => {})
  settleHold('E1', a, true, [])
  assert.equal(jobOf(a)?.state, 'unsure')
  settleHold('E1', a, false, [])
  assert.match(jobOf(a)!.text!, /재개했어요.*카드에서 확인/)
})

test('반대로 바뀐 뒤에는 결과를 모르던 옛 요청을 다시 보내지 않음', async (t) => {
  for (const type of ['HOLD', 'RESUME'] as const) {
    const a: HoldAction = { type, target: `turn ${type}`, scope: 'LINE' }
    const sent = serve(t, [lost, () => ok({}), () => ok({})])
    await applyHold('E1', a, '처음', () => {})
    await applyHold('E1', { ...a, type: type === 'HOLD' ? 'RESUME' : 'HOLD' }, '반대', () => {})
    await applyHold('E1', a, '다시', () => {})
    assert.deepEqual(sent.map((s) => s.reason), ['처음', '반대', '다시'])
    assert.equal(new Set(sent.map((s) => s.key)).size, 3)
    assert.equal(jobOf(a)?.late, undefined)
  }
  // 둘 다 결과를 모를 때 먼저 누른 쪽을 다시 보낸 것은 반대쪽보다 앞선 일이라, 반대쪽의 키와 안내를 지우지 않음
  const c: HoldAction = { type: 'RESUME', target: 'both lost', scope: 'LINE' }, after: HoldAction = { ...c, type: 'HOLD' }
  const keys = serve(t, [lost, lost, () => ok({}), () => ok({})])
  for (const a of [c, after, c]) await applyHold('E1', a, '예산', () => {})
  assert.equal(jobOf(after)?.state, 'unsure')
  await applyHold('E1', after, '예산', () => {})
  assert.equal(keys[3].key, keys[1].key)
  // 다른 곳에서 반대로 바꿨으면 처음 결과를 받고, 지금 상태와 다를 수 있다고 알림
  const b: HoldAction = { type: 'HOLD', target: 'elsewhere', scope: 'LINE' }
  const sent = serve(t, [lost, () => ok({})])
  await applyHold('E1', b, '예산', () => {})
  settleHold('E1', b, false, [record('HOLD', 1, 'elsewhere')])
  assert.equal(jobOf(b)?.state, 'unsure')
  await applyHold('E1', b, '예산', () => {})
  assert.equal(jobOf(b)?.late, true)
  assert.equal(sent[0].key, sent[1].key)
})

test('처리하는 동안 새 카드가 나와도 실패와 결과를 보임', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const a: HoldAction = { type: 'HOLD', target: 'cards', scope: 'LINE', at: 500 }
  const same = { ...a, at: 2000 }, other: HoldAction = { ...same, type: 'RESUME' } // 누른 뒤, 끝나기 전에 나온 카드
  const late = (answer: () => Response) => () => { t.mock.timers.setTime(3000); return answer() }
  serve(t, [late(() => refuse(503, 'ERP_UNAVAILABLE')), late(() => ok({}))])
  await applyHold('E1', a, '예산', () => {})
  assert.equal(jobFor(same)?.state, 'failed')
  assert.equal(jobFor(a, same), undefined) // 같은 일의 새 카드가 보임
  assert.equal(jobFor(a, other)?.state, 'failed')
  t.mock.timers.setTime(1000)
  await applyHold('E1', a, '예산', () => {})
  assert.equal(jobFor(same)?.state, 'done')
  assert.equal(jobFor(a, same)?.state, 'done')
  assert.equal(jobFor({ ...a, at: 4000 }), undefined) // 끝난 뒤에 부탁한 카드
})

test('이미 재개했거나 끝난 업무라고 하면 다시 누르게 두지 않고, 끝난 일은 쓰던 사유를 지움', async (t) => {
  const line = (type: HoldAction['type'], target: string): HoldAction => ({ type, target, scope: 'LINE' })
  for (const [a, answers, text] of [
    [line('RESUME', 'resumed'), [lost, () => refuse(409, 'NOT_RESUMABLE')], /이미 재개했거나 끝난 업무/],
    [line('HOLD', 'closed'), [() => refuse(409, 'LINE_CLOSED')], /끝난 업무라 처리하지 않았어요/],
    [line('HOLD', 'held'), [() => ok({})], /보류했어요/],
  ] as const) {
    store.clear()
    for (const type of ['HOLD', 'RESUME'] as const) store.set(`unsent E1 ${pathOf(a, type)}`, '예산')
    serve(t, [...answers])
    for (const _ of answers) {
      assert.equal(store.size, 2)
      await applyHold('E1', a, '예산', () => {})
    }
    assert.equal(jobOf(a)?.state, 'done')
    assert.match(jobOf(a)!.text!, text)
    assert.equal(store.size, 0)
  }
})

test('로그인이 풀리면 알리고 쓰던 사유를 남김', async (t) => {
  const a: HoldAction = { type: 'HOLD', target: 'out', scope: 'LINE' }
  store.set(`unsent E1 ${pathOf(a, 'HOLD')}`, '예산')
  serve(t, [() => refuse(401, 'AUTH_REQUIRED')])
  let out = 0
  await applyHold('E1', a, '예산', () => out++)
  assert.equal(out, 1)
  assert.equal(store.size, 1)
})

test('채팅 카드에서 보류한 뒤에는 그 보류의 재개만 이어서 보임', async (t) => {
  const a: HoldAction = { type: 'HOLD', target: 'card', scope: 'LINE', at: Date.now() }
  assert.equal(resumeOf(a, jobFor(a)), undefined)
  serve(t, [() => ok({}), () => ok({}), lost, () => ok({})])
  await applyHold('E1', { ...a, type: 'RESUME' }, '보류하기 전', () => {})
  await new Promise((r) => setTimeout(r, 2))
  await applyHold('E1', a, '예산', () => {})
  const resume = resumeOf(a, jobFor(a))!
  assert.equal(resume.type, 'RESUME')
  assert.equal(jobFor(resume), undefined)
  await applyHold('E1', a, '다시', () => {})
  await applyHold('E1', a, '다시', () => {})
  assert.equal(resumeOf(a, jobFor(a)), undefined) // 뒤늦게 확인한 보류
})

test('새 카드에서 보류한 뒤 누른 재개가 끝나지 않으면 새 카드에만 보임', async (t) => {
  const old: HoldAction = { type: 'HOLD', target: 'again', scope: 'LINE', at: Date.now() }
  const resume: HoldAction = { ...old, type: 'RESUME' }
  const fresh = { ...old }
  serve(t, [() => refuse(403, 'FORBIDDEN'), () => ok({}), lost, lost, () => ok({})])
  await applyHold('E1', old, '예산', () => {})
  assert.equal(jobFor(old)?.state, 'failed')
  assert.equal(resumeOf(old, jobFor(old)), undefined) // 거절된 보류
  await applyHold('E1', fresh, '예산', () => {})
  await applyHold('E1', resume, '확보', () => {})
  assert.equal(jobFor(resume)?.state, 'unsure')
  assert.equal(jobFor(resume, fresh), undefined)
  assert.equal(jobFor(resume, { ...fresh, at: Date.now() + 1000 })?.state, 'unsure') // 새 카드에서 아직 보류하지 않음
  await applyHold('E1', resume, '확보', () => {})
  await applyHold('E1', resume, '확보', () => {})
  assert.equal(jobFor(resume, fresh)?.state, 'done')
})

test('결과가 나오면 다른 탭에 알리고, 다른 탭의 알림을 받으면 다시 읽게 함', async (t) => {
  const other = new BroadcastChannel('venfit-holds')
  const heard = () => new Promise<void>((r) => { other.onmessage = () => r() })
  let told = () => {}
  const stop = watchHolds(() => told())
  t.after(() => { stop(); other.close() })
  serve(t, [() => ok({})])
  const sent = heard()
  await applyHold('E1', { type: 'HOLD', target: 'tabs', scope: 'LINE' }, '예산', () => {})
  await sent
  const before = holdsEnded()
  const got = new Promise<void>((r) => { told = r })
  watchHolds(() => {})() // 다른 화면이 사라져도 계속 들음
  other.postMessage('')
  await got
  assert.equal(holdsEnded(), before + 1)
})
