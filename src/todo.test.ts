import assert from 'node:assert/strict'
import { test } from 'node:test'
import { missedOf, noteOf, requestItem, rowsOf, taskItem, type MyRequest, type Row } from './todo.ts'

const now = new Date('2026-12-27T03:00:00Z')
const row: Row = { group: 'NO_DUE', type: 'REPLY_ARRIVED', purchaseRequestId: 'p', purchaseRequestLineId: 'b', vendorName: '한빛정밀', onHold: false }
const pr = { erpPrNo: 'PR-1', lines: [{ purchaseRequestLineId: 'a', itemName: '볼트' }, { purchaseRequestLineId: 'b', itemName: '베어링' }] }
const whole = { type: 'NEW_PR', purchaseRequestLineId: undefined, vendorName: undefined }

test('기한이 급한 묶음부터 늘어놓고, 빠진 묶음은 건너뜀', () => {
  const due = { NO_DUE: [row], UPCOMING: [{ ...row, type: 'APPROVAL_PENDING' }], OVERDUE: [{ ...row, type: 'DEADLINE' }] }
  const order = (groups: Parameters<typeof rowsOf>[0]['groups']) => rowsOf({ asOf: '', groups }).map((r) => [r.group, r.type])
  assert.deepEqual(order({ ...due, DUE_TODAY: [{ ...row, type: 'VENDOR_QUESTION' }] }), [['OVERDUE', 'DEADLINE'], ['DUE_TODAY', 'VENDOR_QUESTION'], ['UPCOMING', 'APPROVAL_PENDING'], ['NO_DUE', 'REPLY_ARRIVED']])
  assert.deepEqual(order(due), [['OVERDUE', 'DEADLINE'], ['UPCOMING', 'APPROVAL_PENDING'], ['NO_DUE', 'REPLY_ARRIVED']])
})

test('해당 품목의 이름으로 묻는 문장을 만듦', () => {
  assert.deepEqual(taskItem(row, pr, now), { id: 'REPLY_ARRIVED · p · b · 한빛정밀', title: '베어링 · 한빛정밀', pr: 'PR-1', sub: '업체 회신 도착', action: '회신 보기', ask: 'PR-1 베어링 한빛정밀 회신을 보여 주세요', request: row.purchaseRequestId })
  assert.equal(taskItem({ ...row, ...whole }, pr, now).title, '볼트 외 1개')
  assert.equal(taskItem({ ...row, type: 'NEW_KIND' }, pr, now).sub, '확인할 일')
})

test('추천 실패와 중단, 최종 업체 선정 대기를 구분하고, 묻는 문장은 보여 달라고만 함', () => {
  const of = (type: string) => { const { sub, ask } = taskItem({ ...row, type, vendorName: undefined }, pr, now); return [sub, ask] }
  assert.deepEqual(of('RECOMMENDATION_FAILED'), ['추천 실패', 'PR-1 베어링 업체 추천이 왜 실패했는지 알려 주세요'])
  assert.deepEqual(of('RECOMMENDATION_STOPPED'), ['추천 중단', 'PR-1 베어링 업체 추천이 왜 중단됐는지 알려 주세요'])
  assert.deepEqual(of('VENDOR_SELECTION_PENDING'), ['최종 업체 선정 대기', 'PR-1 베어링 견적 비교 결과를 보여 주세요'])
})

test('기한과 보류를 함께 보여 줌', () => {
  const sub = (o: Partial<Row>) => taskItem({ ...row, ...o }, pr, now).sub
  assert.equal(sub({ group: 'OVERDUE', dueAt: '2026-12-25T03:00:00Z', onHold: true }), '업체 회신 도착 · 기한 12월 25일 지남 · 보류 중')
  assert.equal(sub({ group: 'UPCOMING', dueAt: '2026-12-29T03:00:00Z' }), '업체 회신 도착 · 기한 12월 29일')
})

test('구매요청 전체의 할 일에서는 삭제된 품목을 빼고, 그 품목의 할 일이면 이름을 보여 줌', () => {
  const some = { ...pr, lines: [{ ...pr.lines[0], closedAt: '2026-12-26T00:00:00Z' }, pr.lines[1]] }
  assert.equal(taskItem({ ...row, ...whole }, some, now).ask, 'PR-1 베어링 구매요청 내용을 보여 주세요')
  assert.equal(taskItem({ ...row, purchaseRequestLineId: 'a' }, some, now).title, '볼트 · 한빛정밀')
})

test('구매요청을 읽는 중이거나 읽지 못하면 묻지 못하게 하고 이유를 적음', () => {
  assert.deepEqual([taskItem(row, undefined, now).ask, taskItem(row, undefined, now).sub], [undefined, '업체 회신 도착 · 구매요청 정보를 불러오는 중'])
  assert.deepEqual([taskItem(row, null, now).ask, taskItem(row, null, now).sub], [undefined, '업체 회신 도착 · 구매요청 정보를 불러오지 못함'])
  assert.equal(taskItem({ ...row, purchaseRequestLineId: 'x' }, pr, now).ask, undefined)
  assert.equal(taskItem({ ...row, ...whole }, null, now).title, '새 구매요청')
})

test('내 요청은 마지막으로 끝난 단계를 보여 줌', () => {
  const r: MyRequest = { purchaseRequestId: 'p', erpPrNo: 'PR-1', registeredAt: '2026-12-26T03:00:00Z', itemNames: ['볼트', '너트'], stage: 'RFQ', onHold: true, asOf: '' }
  assert.deepEqual(requestItem(r, now), { id: 'p', title: '볼트 외 1개', pr: 'PR-1', sub: '견적 요청 완료 · 보류 중 · 등록 12월 26일', action: '진행 보기', ask: 'PR-1 진행 상황을 알려 주세요' })
  assert.equal(requestItem({ ...r, stage: null, onHold: false }, now).sub, '업체 추천 전 · 등록 12월 26일')
  assert.equal(requestItem({ ...r, registeredAt: null }, now).sub, '견적 요청 완료 · 보류 중')
  assert.equal(requestItem({ ...r, deletedAt: '2026-12-27T00:00:00Z' }, now).sub, '삭제됨 · 등록 12월 26일')
})

test('할 일 없음, 일부 실패, 전체 실패를 나눠 안내함', () => {
  const note = (o: Partial<Parameters<typeof noteOf>[0]>) => noteOf({ busy: false, error: '', partial: false, count: 0, none: '없음', ...o })
  assert.equal(note({}), '없음')
  for (const count of [0, 2]) assert.match(note({ partial: true, count })!, /일부/)
  assert.equal(note({ partial: true, count: 2, missed: missedOf(['APPROVAL_PENDING', 'DEADLINE', 'NEW_KIND', 'NEW_KIND2']) }), '일부를 불러오지 못했어요. 확인하지 못한 것: 승인 대기, 업체 회신 대기, 그 밖의 할 일')
  assert.equal(note({ partial: true, missed: missedOf([]) }), '일부를 불러오지 못했어요. 빠진 것이 있을 수 있어요.')
  assert.equal(note({ error: '오류 문구', partial: true, count: 2 }), '불러오지 못했어요. 오류 문구')
  assert.equal(note({ busy: true }), '불러오는 중이에요.')
  assert.equal(note({ busy: true, partial: true, count: 2 }), '불러오는 중이에요.')
  assert.equal(note({ count: 2 }), undefined)
})
