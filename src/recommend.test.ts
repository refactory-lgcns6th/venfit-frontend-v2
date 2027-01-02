import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changesOf, choosable, closedOf, diggable, digRefusedOf, evidenceOf, excludedOf, findingOf, judgedOf, judgmentsOf, needsAck, refusedOf, renewed, rerunBodyOf, rerunnable, rerunRefusedOf, shownOf, specOf, stateOf, tradesOf, unknownsOf, unsentConditions, usedUp, vendorInfoOf, type Evidence, type Run, type Vendor } from './recommend.ts'

const vendor: Vendor = { evalCandidateId: 'c1', vendorId: 1, vendorName: '한빛정밀', isExistingSupplier: true, erpTradingStatus: 'TRADABLE', rank: 1, reason: '', specMatch: 'PARTIAL', matchedSpecCount: 3, totalSpecCount: 4, judgments: [] }
const judge = (verdict: 'MET' | 'UNKNOWN', criterionKey = 'mock', isRequired = false) => ({ criterionKey, isRequired, verdict })
const run = (change: Partial<Run> = {}): Run => ({ evalRunId: 'r1', trigger: 'PR_REGISTERED', criteria: [], status: 'DONE', result: 'RECOMMENDED', noneReason: null, exclusions: [], hasMore: false, isFallbackModel: false, fallbackAckAt: null, vendors: [vendor], ...change })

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
  assert.deepEqual(judgedOf({ ...vendor, judgments: [judge('MET'), judge('UNKNOWN')] }), { text: '2개 중 1개 충족', sub: '미확인 1개' })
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
  const done = dig({ status: 'DONE', result: 'RECOMMENDED' })
  assert.deepEqual([done, dig({ status: 'DONE', result: 'LOOKUP_FAILED' }), run({ ...done, next: { by: 'EVIDENCE_REQUEST', stopped: '끝까지 못함' } }), run()].map(renewed), [true, false, false, false])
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

test('미확인 조건은 판정 목록에 없어도 사유와 함께 나오고 필수 조건을 표시함', () => {
  const found = { judgments: [{ criterionKey: 'A', criterionSource: 'PR_EXTRA', verdict: 'UNKNOWN', reason: '판단하지 않음', evidences: [] }], unknownItems: [{ criterionKey: 'A', reason: 'CONFLICT', needed: 'product_certification' }, { criterionKey: 'B', reason: 'NO_RESULT' }, { criterionKey: 'C', reason: 'NO_RESULT', needed: 'new_code' }] } as unknown as Evidence
  const [a, b, c] = judgmentsOf(found, { ...vendor, judgments: [judge('UNKNOWN', 'A', true)] }, [])
  assert.equal(a.label, '이번 요청 조건 · 필수')
  assert.equal(a.missing, '자료끼리 내용이 다름 · 필요한 자료: 제품 인증')
  assert.equal(b.result, '미확인')
  assert.equal(b.missing, '찾아봤지만 자료가 없음')
  assert.equal(c.missing, '찾아봤지만 자료가 없음') // 모르는 항목 코드는 보여 주지 않음
})

test('근거 주소는 웹 주소일 때만 링크로 만듦', () => {
  assert.equal(evidenceOf({ evidenceId: 'e', sourceUrl: 'https://a.example.com/x?y=1' }).host, 'a.example.com')
  for (const sourceUrl of ['javascript:alert(1)', '/files/1', '', null]) assert.equal(evidenceOf({ evidenceId: 'e', sourceUrl }).href, undefined)
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  assert.match(evidenceOf({ evidenceId: 'e', referenceDate: today }).text, /^\d+년 \d+월 \d+일 기준$/)
  assert.equal(evidenceOf({ evidenceId: 'e', locator: '3쪽', capturedAt: '2020-01-01T00:00:00Z' }).text, '3쪽 · 2020년 1월 1일 수집')
})

test('거래 실적은 최근부터 보여 주고 ERP가 주지 않은 값을 구분함', () => {
  const [recent, old] = tradesOf({ status: 'FOUND', records: [
    { date: '2025-03-02', itemCode: null, itemName: '미확인', qty: '5.000', unitPrice: null, appliedAt: '2025-03-02' },
    { date: '2026-10-05', itemCode: 'B-8', itemName: '육각볼트', qty: '1200.000', unitPrice: '85.50', leadTimeDays: 0, appliedAt: '2026-10-07' },
  ] })
  assert.deepEqual(recent, { name: '육각볼트', day: '2026년 10월 5일', text: '수량 1,200 · 단가 85.5원 · 납기 0일', note: '품목 코드 B-8 · 2026년 10월 7일 기준' })
  assert.deepEqual(old, { name: '품목명 확인 안 됨', day: '2025년 3월 2일', text: '수량 5 · 단가 확인 안 됨 · 납기 확인 안 됨', note: '' })
})

test('입고 실적은 먼저 보여 주고, 제조 근거로 보이지 않게 기준 월만 알려 줌', () => {
  const { registrations, items, summaries } = vendorInfoOf({
    registrations: [{ businessRegNo: '0000001014', bizStatus: '계속사업자', bizStatusAsOf: '2025-12-01T00:00:00Z' }, { businessRegNo: '0000009014', bizStatus: null, bizStatusAsOf: null }],
    items: [
      { rawName: '리프트 핀 A', supplyKind: 'manufacturer', collectionOrigin: 'BASE', checkedAt: '2025-12-01T00:00:00Z', specs: [{ name: '재질', value: '알루미나' }] },
      { rawName: '입고 핀', collectionOrigin: 'TRANSACTION', referenceDate: '2026-11-01', checkedAt: '2026-12-29T00:00:00Z', specs: [{ name: '길이', value: 120, unit: 'mm' }, { name: '코팅', value: false, unit: null }] },
    ],
    supplySummaries: [{ itemName: '세라믹 핀', spec: [{ axis: '지름', value: 5, unit: 'mm' }] }],
  })
  assert.deepEqual(registrations, [{ no: '000-00-01014', status: '계속사업자 · 2025년 12월 1일 확인' }, { no: '000-00-09014', status: '영업 상태 확인 안 됨' }])
  assert.deepEqual(items[1], { name: '리프트 핀 A', role: '제조사', specs: '재질 알루미나', note: '공개된 판매 정보 · 2025년 12월 1일 확인' })
  assert.deepEqual(items[0], { name: '입고 핀', role: undefined, specs: '길이 120mm · 코팅 아니요', note: '우리 회사 입고 실적 · 2026년 11월 기준' })
  assert.deepEqual(summaries, [{ name: '세라믹 핀', specs: '지름 5mm' }])
})

test('삭제된 것이 품목인지 구매요청인지와 시각을 알려 줌', () => {
  const closedAt = '2026-12-29T01:20:00Z'
  assert.match(closedOf({ closedReason: 'LINE_DELETED', closedAt })!, /이 품목이 삭제돼.* 2026년 12월 29일 오전 10:20/)
  assert.match(closedOf({ closedReason: 'PR_DELETED', closedAt })!, /구매요청이 삭제돼/)
  assert.equal(closedOf({}), undefined)
})

test('끝난 추천에서만 고르고, 대체 모델 결과는 재확인이 필요함', () => {
  assert.ok(choosable(run()))
  for (const status of ['EVALUATING', 'STOPPED', 'FAILED']) assert.equal(choosable(run({ status })), false)
  assert.equal(choosable(run({ result: 'LOOKUP_FAILED' })), false)
  assert.equal(needsAck(run()), false)
  assert.ok(needsAck(run({ isFallbackModel: true })))
  assert.equal(needsAck(run({ isFallbackModel: true, fallbackAckAt: '2026-12-28T00:00:00Z' })), false)
})

test('표의 업체에 모두 요청했고 더 찾을 후보도 없을 때만 고를 업체가 없다고 봄', () => {
  const two = run({ vendors: [vendor, { ...vendor, vendorId: 2 }] })
  assert.equal(usedUp(two, []), false)
  assert.equal(usedUp(two, [{ vendorId: 1 }]), false)
  assert.ok(usedUp(two, [{ vendorId: 1 }, { vendorId: 2 }, { vendorId: 9 }]))
  assert.equal(usedUp({ ...two, hasMore: true }, [{ vendorId: 1 }, { vendorId: 2 }]), false)
})

test('모르는 오류는 서버 문장을 그대로, 응답을 못 받으면 확인하라고 보여 줌', () => {
  for (const code of ['NETWORK', 'UNKNOWN', 23]) assert.match(refusedOf({ code, message: '다시 시도해 주세요.' }), /확인하지 못했어요/)
  assert.match(refusedOf({ code: 'RFQ_ALREADY_SENT', message: 'x' }), /이미 보낸/)
  assert.equal(refusedOf({ code: 'ERP_UNAVAILABLE', message: '잠시 뒤 다시 시도해 주세요.' }), '잠시 뒤 다시 시도해 주세요.')
})

test('보류한 품목은 진행 중이라고 하지 않고, 끝난 결과의 안내는 바꾸지 않음', () => {
  for (const r of [run({ status: 'EVALUATING' }), run({ status: 'COLLECTING', trigger: 'EVIDENCE_REQUEST' }), run({ status: 'EVALUATING', trigger: 'ADDED_CONDITION' })]) assert.match(stateOf(r, true)!.text, /^보류 중이에요\. 재개하면/)
  assert.deepEqual(stateOf(run({ status: 'FAILED' }), true), stateOf(run({ status: 'FAILED' })))
  assert.equal(stateOf(run(), true), undefined)
})

test('추가 후보 요청의 응답을 받지 못하면 같은 키로 다시 보내게 함', () => {
  for (const code of ['NETWORK', 'UNKNOWN', 23]) assert.equal(findingOf({ code, message: '' }).lost, true) // 시간 초과는 code가 숫자임
  assert.deepEqual([findingOf({ code: 'RECOMMENDATION_IN_PROGRESS', message: '' })].map((f) => [f.lost, f.recheck]), [[undefined, true]])
  assert.deepEqual(findingOf({ code: 'NOT_FOUND', message: '없음' }), { text: '없음' })
  assert.match(findingOf({ code: 'VALIDATION_FAILED', message: '', details: [{ field: 'evalRunId' }] }).text, /추가로 추천할 업체가 없어요/)
  assert.equal(findingOf({ code: 'VALIDATION_FAILED', message: '서버 문장', details: [] }).text, '서버 문장')
})

test('정상 완료한 추천이 없으면 실패한 재추천의 조건이 아니라 등록 때의 조건을 보여 줌', () => {
  const [base, mine] = [{ criterionKey: 'A', criterionSource: 'BASE', isRequired: false, text: '공급 역량' }, { criterionKey: 'B', criterionSource: 'BUYER_ADDED', isRequired: true, text: '방문 실사' }]
  const shown = (change: Partial<Run>) => shownOf([run({ trigger: 'ADDED_CONDITION', criteria: [base, mine], ...change })])!.criteria
  assert.deepEqual([shown({ status: 'FAILED' }), shown({ result: 'LOOKUP_FAILED' })], [[base], [base]])
  assert.equal(shownOf([run({ trigger: 'ADDED_CONDITION', status: 'FAILED' })], run({ result: 'LOOKUP_FAILED' }))!.next, undefined) // 조회에 실패한 첫 추천은 보여 줄 앞 결과가 아님
  assert.deepEqual([shown({ status: 'EVALUATING' }), shown({})], [[base, mine], [base, mine]]) // 진행 중이거나 정상 완료함
})

test('조건 문구를 받은 끝난 추천에서만 재추천할 수 있음', () => {
  const criteria = [{ criterionKey: 'A', criterionSource: 'BASE', isRequired: false, text: '공급 역량' }]
  assert.deepEqual([run({ criteria }), run({ criteria, result: 'NONE' }), run({ criteria, next: { by: 'ADDED_CONDITION', stopped: '끝까지 못함' } })].map(rerunnable), [true, true, true])
  assert.deepEqual([run({ criteria, status: 'FAILED' }), run({ criteria, status: 'STOPPED' }), run({ criteria, result: 'LOOKUP_FAILED' })].map(rerunnable), [true, true, true]) // 첫 추천부터 마치지 못함
  assert.deepEqual([run(), run({ criteria, status: 'EVALUATING' }), run({ criteria, next: { by: 'ADDED_CONDITION', stopped: false } })].map(rerunnable), [false, false, false])
  const found = { judgments: [{ criterionKey: 'A', criterionSource: 'BASE', verdict: 'MET', reason: null, evidences: [] }], unknownItems: [] } as unknown as Evidence
  assert.equal(judgmentsOf(found, vendor, criteria)[0].label, '공급 역량')
})

test('재추천 요청의 응답을 받지 못하면 같은 키로 다시 보내게 함', () => {
  const lost = rerunRefusedOf({ code: 'NETWORK', message: '' })
  assert.ok(lost.lost && lost.recheck && /다시 추천/.test(lost.text))
  assert.deepEqual(rerunRefusedOf({ code: 'VALIDATION_FAILED', message: '조건 오류' }), { text: '조건 오류' })
  const busy = rerunRefusedOf({ code: 'RECOMMENDATION_IN_PROGRESS', message: '' })
  assert.ok(busy.recheck && !busy.lost && /조건은 남아.*끝난 뒤 다시 요청/.test(busy.text))
})

test('바꾼 조건만 보내고, 이미 반영된 조건은 다시 보내지 않음', () => {
  assert.equal(rerunBodyOf({ rows: [{ text: '  ', isRequired: true }], removes: [] }), undefined)
  assert.deepEqual(rerunBodyOf({ rows: [{ text: ' 인증 보유 ', isRequired: true }, { text: '', isRequired: false }], removes: [] }), { conditions: [{ text: '인증 보유', isRequired: true }], removeCriterionKeys: [] })
  assert.deepEqual(rerunBodyOf({ rows: [], removes: ['K'] }), { conditions: [], removeCriterionKeys: ['K'] })
  const criteria = [{ criterionKey: 'K', criterionSource: 'BUYER_ADDED', isRequired: true, text: '인증 보유' }]
  const saved = JSON.stringify({ rows: [{ text: '인증 보유', isRequired: true }, { text: '인증 보유', isRequired: false }, { text: ' ', isRequired: true }], removes: ['K', '없어진 조건'] })
  assert.deepEqual(unsentConditions(saved, criteria), { rows: [{ text: '인증 보유', isRequired: false }], removes: ['K'] })
  assert.deepEqual(unsentConditions('', criteria), { rows: [], removes: [] })
})

test('앞선 추천과 비교해 달라진 조건과 업체의 앞뒤 순위를 알려 줌', () => {
  const c = (criterionKey: string, text?: string) => ({ criterionKey, criterionSource: 'BUYER_ADDED', isRequired: false, text })
  const v = (vendorId: number, rank: number) => ({ ...vendor, vendorId, rank })
  const { added, removed, vendors } = changesOf(run({ criteria: [c('A', '가'), c('B', '나')], vendors: [v(1, 1), v(2, 2)] }), run({ criteria: [c('A', '가'), c('C', '다'), c('D')], vendors: [v(2, 1), v(3, 2)] }))
  assert.deepEqual([added, removed].map((l) => l.map((x) => x.name)), [['다', '담당자가 추가한 조건'], ['나']]) // 문구가 없어도 달라진 것은 알림
  assert.deepEqual(vendors.map((x) => [x.vendorId, x.before?.rank, x.now?.rank]), [[2, 2, 1], [3, undefined, 2], [1, 1, undefined]])
})

test('추천이 0곳이어도 조사할 수 있고, 후보가 없거나 조사 중이면 할 수 없음', () => {
  assert.deepEqual([run(), run({ result: 'NONE', vendors: [] }), run({ trigger: 'EVIDENCE_REQUEST', status: 'FAILED' }), run({ next: { by: 'EVIDENCE_REQUEST', stopped: '끝까지 못함' } })].map(diggable), [true, true, true, true])
  assert.deepEqual([run({ result: 'NONE', noneReason: 'NO_CANDIDATE' }), run({ next: { by: 'EVIDENCE_REQUEST', stopped: false } }), run({ status: 'EVALUATING' }), run({ result: 'LOOKUP_FAILED' })].map(diggable), [false, false, false, false])
})

test('자료로 확인할 수 있는 미확인 조건만 묶어서 조사할 수 있고, 영업 상태는 뺌', () => {
  const judged = (criterionKey: string, verdict: 'MET' | 'UNKNOWN') => ({ criterionKey, criterionSource: 'BASE', verdict, reason: criterionKey, evidences: [] })
  const found = { judgments: [judged('A', 'UNKNOWN'), judged('B', 'UNKNOWN'), judged('C', 'MET'), judged('D', 'UNKNOWN'), judged('E', 'UNKNOWN')], unknownItems: [] } as unknown as Evidence
  const criteria = [{ criterionKey: 'A', metaCode: 'cert' }, { criterionKey: 'B', metaCode: 'cert' }, { criterionKey: 'C', metaCode: 'moq' }, { criterionKey: 'D', metaCode: 'business_status' }, { criterionKey: 'E' }].map((c) => ({ ...c, criterionSource: 'BASE', isRequired: false }))
  assert.deepEqual(unknownsOf(judgmentsOf(found, vendor, criteria), criteria).map((u) => [u.metaCode, u.items.map((i) => i.text)]), [['cert', ['A', 'B']]])
})

test('조사 횟수를 다 쓰면 이유를 알리고, 응답을 못 받으면 다시 확인하게 함', () => {
  assert.match(digRefusedOf({ code: 'METADATA_LIMIT_REACHED', message: '' }).text, /모두 써서/)
  assert.ok(digRefusedOf({ code: 'NETWORK', message: '' }).lost)
})

test('이미 조사 중이면 다시 확인하게 하고, 보류 중이면 재개한 뒤 요청하게 함', () => {
  const busy = digRefusedOf({ code: 'RECOMMENDATION_IN_PROGRESS', message: '' })
  assert.deepEqual([busy.recheck, busy.lost], [true, undefined])
  const held = digRefusedOf({ code: 'BUYER_HOLD', message: '' })
  assert.match(held.text, /재개한 뒤/)
  assert.equal(held.recheck, undefined)
})
