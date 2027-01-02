import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockedOf, excludedOf, keyFor, missedOf, NOT_SELECTED, recoveredOf, selectedOf, staysUnsure, targetOf, UNSURE, unselectedOf } from './select.ts'

const target = { rfqVendorId: 'a', vendorName: '가', finalAmount: '182000.00' }

test('ERP가 받을 수 없으면 이유를 구분하고, 보낼 견적이 없으면 선정은 막지 않음', () => {
  const why = (reason: string | null, erpStatus: string | null = null, targets = [target]) => blockedOf({ erpCondition: { ready: false, reason, erpStatus }, targets })
  assert.equal(new Set([why('NOT_APPROVED'), why('NOT_APPROVED', 'rejected'), why('CLOSED'), why('DELETED'), why(null)]).size, 5)
  assert.equal(why('NOT_APPROVED', null, []), undefined)
  assert.ok(why('DELETED', null, []))
  assert.equal(blockedOf({ erpCondition: { ready: true }, targets: [target] }), undefined)
})

test('보낼 견적과 빠진 견적을 이유와 함께 적음', () => {
  assert.deepEqual(targetOf({ ...target, deliveryDate: '2027-01-12', validUntil: '2026-12-28' }, '2026-12-29'), { amount: '182,000원', due: '2027년 1월 12일', expired: true })
  assert.deepEqual(targetOf({ ...target, leadTimeDays: 10, validUntil: '2026-12-29' }, '2026-12-29'), { amount: '182,000원', due: '10일', expired: false })
  assert.deepEqual(excludedOf({ excluded: [{ rfqVendorId: 'a', vendorName: '가', reason: 'ERP_UNREGISTERED' }, { rfqVendorId: 'b', vendorName: '나', reason: '단가 재협의' }] }), ['가 (ERP 거래처 등록 필요)', '나 (단가 재협의)'])
})

test('접수를 확인하지 못한 것과 선정 결과를 모르는 것을 완료로 말하지 않음', () => {
  assert.match(selectedOf('EXECUTING'), /아직 확인하지 못했어요/)
  assert.match(selectedOf('CLOSED'), /선정만 저장/)
  assert.match(selectedOf('CORRECTION_WAIT'), /다르게 접수/)
  assert.match(selectedOf('REPLY_REVIEW_WAIT'), /모두 접수했어요/)
  assert.match(recoveredOf({ targets: [target] }), /ERP 전송을 승인/)
  assert.equal(recoveredOf({ targets: [] }), selectedOf('CLOSED'))
  assert.doesNotMatch(recoveredOf(undefined), /승인/)
  assert.equal(unselectedOf({ code: 'NETWORK', message: 'x' }), undefined) // UNSURE로 따로 알림
  assert.match(UNSURE, /두 번 보내지 않고/)
  assert.match(unselectedOf({ code: 'NETWORK', message: 'x' }, false)!, /^저장됐는지/) // 추천 이유만 확인한 것
  assert.equal(unselectedOf({ code: 'VENDOR_NOT_ELIGIBLE', message: '서버' }), '서버')
})

test('응답을 잃은 선정은 확실히 거절될 때까지 모르는 것으로 둠', () => {
  for (const code of ['NETWORK', 'UNKNOWN']) assert.equal(staysUnsure({ code }, false), true)
  for (const code of ['NETWORK_NOT_ALLOWED', 'ERP_UNAVAILABLE', 'AUTH_REQUIRED']) assert.deepEqual([staysUnsure({ code }, true), staysUnsure({ code }, false)], [true, false])
  for (const code of ['BUYER_HOLD', 'VERSION_MISMATCH', 'REVIEW_VERSION_STALE']) assert.equal(staysUnsure({ code }, true), false)
})

test('같은 업체와 이유로 다시 보내면 같은 키를 씀', () => {
  const keys = new Map<string, string>()
  assert.equal(keyFor(keys, 'a'), keyFor(keys, 'a'))
  assert.notEqual(keyFor(keys, 'a'), keyFor(keys, 'b'))
})

test('카드가 사라진 뒤에 온 선정 오류는 다시 열었을 때 까닭을 알림', () => {
  assert.match(missedOf({ code: 'NETWORK', message: 'x' })!, /^앞서 보낸 선정/)
  for (const code of ['REVIEW_VERSION_STALE', 'NOT_FOUND']) assert.equal(missedOf({ code, message: 'x' }), NOT_SELECTED)
  assert.match(missedOf({ code: 'BUYER_HOLD', message: 'x' })!, /^보류 중/)
})
