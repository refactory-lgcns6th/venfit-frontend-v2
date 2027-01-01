import assert from 'node:assert/strict'
import { test } from 'node:test'
import { excludedOf, judgedOf, shownOf, specOf, stateOf, type Run, type Vendor } from './recommend.ts'

const vendor: Vendor = { vendorId: 1, vendorName: '한빛정밀', isExistingSupplier: true, erpTradingStatus: 'TRADABLE', rank: 1, reason: '', specMatch: 'PARTIAL', matchedSpecCount: 3, totalSpecCount: 4, judgments: [] }
const run = (change: Partial<Run> = {}): Run => ({ evalRunId: 'r1', trigger: 'PR_REGISTERED', status: 'DONE', result: 'RECOMMENDED', noneReason: null, exclusions: [], hasMore: false, isFallbackModel: false, vendors: [vendor], ...change })

test('맞는 업체가 없는 것과 조회하지 못한 것을 구분함', () => {
  const none = stateOf(run({ result: 'NONE', noneReason: 'NO_CANDIDATE', vendors: [] }))!
  assert.match(none.text, /찾지 못했어요/)
  assert.equal(none.wait, undefined)
  for (const change of [{ result: 'LOOKUP_FAILED' as const }, { status: 'FAILED', result: null }]) assert.match(stateOf(run({ ...change, vendors: [] }))!.text, /없다는 뜻은 아니에요/)
})

test('모두 제외돼 사유가 비면 조건에 안 맞는다고 단정하지 않음', () => assert.equal(stateOf(run({ result: 'NONE', vendors: [] }))!.text, '추천할 수 있는 업체가 없어요.'))

test('한도에 닿아 멈춘 추천은 기다리게 하지 않고, 조회 실패만 다시 확인하게 함', () => {
  const stopped = stateOf(run({ status: 'STOPPED', result: null, vendors: [] }))!
  assert.match(stopped.text, /한도에 닿아/)
  assert.equal(stopped.wait, undefined)
  assert.equal(stateOf(run({ result: 'LOOKUP_FAILED', vendors: [] }))!.wait, true)
})

test('끝나지 않은 추천은 다시 확인할 수 있고, 업체가 있으면 안내가 없음', () => {
  assert.ok(stateOf()!.wait)
  assert.ok(stateOf(run({ status: 'RANKING', result: null, vendors: [] }))!.wait)
  assert.equal(stateOf(run()), undefined)
})

test('5곳 미만일 때만 제외한 업체 수를 알림', () => {
  const exclusions = [{ reason: 'CLOSED', count: 2 }, { reason: 'SPEC_PENDING', count: 1 }]
  assert.equal(excludedOf(run({ exclusions })), '폐업 2곳 · 스펙 검증 보류 1곳')
  assert.equal(excludedOf(run({ exclusions, vendors: Array(5).fill(vendor) })), undefined)
})

test('스펙과 조건 판정을 수로 보여 줌', () => {
  assert.deepEqual(specOf(vendor), { text: '일부 일치', tone: 'warn', sub: '4개 중 3개' })
  assert.deepEqual(specOf({ ...vendor, specMatch: 'PENDING' }), { text: '스펙 검증 보류', tone: 'unk', sub: undefined })
  assert.deepEqual(judgedOf({ ...vendor, judgments: [{ verdict: 'MET' }, { verdict: 'UNKNOWN' }] }), { text: '2개 중 1개 충족', sub: '미확인 1개' })
})

test('근거를 조사하는 동안과 마치지 못했을 때는 앞 추천을 보여 줌', () => {
  const dig = (change: Partial<Run>) => run({ evalRunId: 'r2', trigger: 'EVIDENCE_REQUEST', result: null, vendors: [], ...change })
  const shown = (runs: Run[], now?: Run) => { const r = shownOf(runs, now)!; return [r.evalRunId, r.next && (r.next.stopped ? 'stopped' : 'running')] }
  assert.deepEqual(shown([dig({ status: 'COLLECTING' })], run()), ['r1', 'running'])
  assert.deepEqual(shown([dig({ status: 'FAILED' }), run()]), ['r1', 'stopped'])
  assert.deepEqual(shown([dig({ status: 'DONE', result: 'LOOKUP_FAILED' })], run()), ['r1', 'stopped'])
  assert.deepEqual(shown([dig({ status: 'DONE', result: 'NONE' })], run({ next: { by: 'EVIDENCE_REQUEST', stopped: false } })), ['r2', undefined])
  assert.deepEqual(shown([run({ evalRunId: 'r3', status: 'EVALUATING' })], run()), ['r3', undefined]) // 조사가 아니면 새 실행을 따름
  assert.match(stateOf(shownOf([dig({ status: 'COLLECTING' })])!)!.text, /조사하고 있어요/) // 새로고침해 앞 추천을 모름
  assert.deepEqual(stateOf(dig({ status: 'FAILED' })), { text: '확인 안 된 조건을 끝까지 조사하지 못했어요.' })
  assert.equal(shownOf([]), null)
})

test('재추천하는 동안과 마치지 못했을 때도 앞 추천을 보여 줌', () => {
  const again = (change: Partial<Run>) => run({ evalRunId: 'r2', trigger: 'ADDED_CONDITION', result: null, vendors: [], ...change })
  assert.deepEqual(shownOf([again({ status: 'EVALUATING' }), run()])!.next, { by: 'ADDED_CONDITION', stopped: false })
  assert.deepEqual(shownOf([again({ status: 'FAILED' }), run()])!.next, { by: 'ADDED_CONDITION', stopped: '바꾼 조건으로 다시 추천하지 못했어요.' })
  assert.equal(shownOf([again({ status: 'DONE', result: 'NONE' }), run()])!.evalRunId, 'r2') // 추천이 0곳이어도 새 결과임
  assert.match(stateOf(again({ status: 'EVALUATING' }))!.text, /다시 추천하고/)
})

test('다시 평가하다 한도에 닿은 것과 조회하지 못한 것을 구분해 알림', () => {
  for (const trigger of ['EVIDENCE_REQUEST', 'ADDED_CONDITION']) {
    const again = (change: Partial<Run>) => run({ evalRunId: 'r2', trigger, result: null, vendors: [], ...change })
    const why = (change: Partial<Run>) => shownOf([again(change), run()])!.next!.stopped
    assert.match(String(why({ status: 'STOPPED' })), /^정해진 한도에 닿아 .*못했어요\.$/)
    assert.match(String(why({ status: 'DONE', result: 'LOOKUP_FAILED' })), /^업체를 조회하지 못해 .*못했어요\.$/)
    assert.doesNotMatch(String(why({ status: 'FAILED' })), /한도|조회/)
    assert.match(stateOf(again({ status: 'STOPPED' }))!.text, /^정해진 한도에 닿아/) // 앞 추천이 없음
  }
})
