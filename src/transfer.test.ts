import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addableOf, keptOut, missingOf, openOf, receiptOf, recheckedOf, resentOf, resolutionOf, settledOf, stateOf, unaddedOf, unsentOf, unsettledOf, type Receipt } from './transfer.ts'

const of = (r: Partial<Receipt>): Receipt => ({ handoffReceiptId: 'a', rfqVendorId: 'a', vendorName: '가', status: 'RECEIVED', ...r })

test('접수 결과를 구분하고, 확인하지 못한 것을 접수나 거절로 말하지 않음', () => {
  assert.equal(receiptOf(of({ matched: true, receiptNo: '8017', revision: 1 })), 'ERP가 접수했어요 · 접수번호 8017 · ERP 견적 1판')
  assert.match(receiptOf(of({ matched: true })), /접수번호는 확인하지 못했어요/)
  assert.match(receiptOf(of({ matched: false })), /다르게 접수/)
  assert.match(receiptOf(of({ matched: null })), /같은지는 확인하지 못했어요/)
  assert.equal(receiptOf(of({ status: 'REJECTED', rejectReason: 'QUOTE_CLOSED' })), 'ERP가 거절했어요 · ERP에서 견적을 마감함')
  assert.equal(receiptOf(of({ status: 'REJECTED', rejectReason: 'NEW_CODE' })), 'ERP가 거절했어요 · 사유 코드 NEW_CODE')
  assert.equal(receiptOf(of({ status: 'FAILED', rejectReason: 'ERP_FORBIDDEN' })), 'ERP에 접수되지 않았어요 · ERP 권한이 없음')
  assert.equal(receiptOf(of({ status: 'REJECTED', rejectReason: 'RFQ_NOT_PUBLISHED' })), 'ERP가 거절했어요 · ERP에 견적요청이 없음')
  assert.equal(receiptOf(of({ status: 'REJECTED' })), 'ERP가 거절했어요')
  assert.match(receiptOf(of({ status: 'REJECTED', rejectReason: 'QUOTE_VERSION_CHANGED' })), /^ERP로 보내지 않았어요/)
  assert.match(receiptOf(of({ status: 'FAILED', rejectReason: 'MANUAL_CONFIRMED_NOT_RECEIVED' })), /담당자가/)
  assert.doesNotMatch(receiptOf(of({ status: 'UNKNOWN' })), /거절|접수했어요/)
})

test('결과를 모르는 견적이 남은 전송만 다시 확인하게 함', () => {
  const open = (r: Partial<Receipt>) => openOf({ receipts: [of({ matched: true }), of(r)] })
  assert.deepEqual([{ status: 'UNKNOWN' }, { status: 'PENDING' }, { matched: null }, { matched: false }, { status: 'REJECTED' }, { status: 'FAILED' }].map(open), [true, true, true, false, false, false])
  const t = { draftId: 'd', status: 'EXECUTING', excluded: [], receipts: [of({ status: 'UNKNOWN' })] }
  assert.match(recheckedOf(t), /다시 보내지는 않았어요/)
  assert.doesNotMatch(stateOf(t), /모두/)
  // 모두 접수됐고 내용만 대조하지 못했어도 PARTIAL임
  assert.doesNotMatch(stateOf({ status: 'PARTIAL', receipts: [] }), /일부만|모두/)
})

test('접수번호와 내용 확인, 근거가 있어야 정하고 고른 쪽의 값만 보냄', () => {
  const c = { received: true, receiptNo: ' 8017 ', same: true, note: ' ERP 화면에서 직접 확인함 ' }
  assert.equal(missingOf(c), undefined)
  for (const bad of [{ received: undefined }, { receiptNo: ' ' }, { same: false }, { note: '짧은 근거         ' }]) assert.ok(missingOf({ ...c, ...bad }))
  assert.equal(missingOf({ ...c, received: false, receiptNo: '', same: false }), undefined)
  assert.deepEqual(resolutionOf(c), { resolution: 'CONFIRMED_RECEIVED', receiptNo: '8017', contentConfirmed: true, evidenceNote: 'ERP 화면에서 직접 확인함' })
  assert.deepEqual(resolutionOf({ ...c, received: false }), { resolution: 'CONFIRMED_NOT_RECEIVED', evidenceNote: 'ERP 화면에서 직접 확인함' })
})

test('ERP가 답한 결과와 담당자가 정한 결과를 구분함', () => {
  const said = [['RECEIVED', true, 'NOT_FOUND'], ['RECEIVED', true, 'RECEIVED'], ['RECEIVED', false, 'RECEIVED'], ['FAILED', null, 'NOT_FOUND']] as const
  assert.equal(new Set(said.map(([receiptStatus, matched, erpLookupStatus]) => settledOf({ receiptStatus, matched, erpLookupStatus }))).size, 4)
  assert.match(unsettledOf({ code: 'NETWORK', message: 'x' }), /확인하지 못했어요/)
  for (const code of ['ERP_UNAVAILABLE', 'ALREADY_COMPLETED']) assert.match(unsettledOf({ code, message: 'x' }), /저장하지 않았어요/)
})

test('담당자가 뺀 업체만 다시 보내고, 거절된 업체를 빼고 끝낸 전송은 모두 접수됐다고 하지 않음', () => {
  const excluded = [{ rfqVendorId: 'a', vendorName: '가', reason: 'NO_VALID_QUOTE' }, { rfqVendorId: 'b', vendorName: '나', reason: 'MOQ' }]
  assert.deepEqual(keptOut({ excluded }), [{ rfqVendorId: 'b', reason: 'MOQ' }])
  assert.match(stateOf({ status: 'DONE', receipts: [of({ matched: true })] }), /^보낸 견적이 모두/)
  for (const status of ['DONE', 'REPLY_REVIEW_WAIT']) assert.match(stateOf({ status, receipts: [of({ matched: true }), of({ status: 'REJECTED' })] }), /빼고/)
  assert.match(stateOf({ status: 'CLOSED', receipts: [] }), /보낸 견적이 없어요/)
  assert.match(stateOf({ status: 'CLOSED', receipts: [of({ status: 'REJECTED' })] }), /더 보내지 않고 끝낸/)
})

test('다시 보낸 결과를 모르면 접수됐다고 하지 않음', () => {
  for (const s of ['EXECUTING', 'PARTIAL']) assert.match(resentOf(s), /아직 확인하지 못했어요/)
  assert.doesNotMatch(resentOf('CORRECTION_WAIT'), /보냈|보낸/) // 보내기 직전에 막혀도 같은 상태임
  assert.match(unsentOf({ code: 'NETWORK', message: 'x' }), /확인하지 못했어요/)
  assert.match(unsentOf({ code: 'VERSION_MISMATCH', message: 'x' }), /다시 준비/)
})

test('거래처가 아니라서 빠졌고 접수되지 않은 업체만 추가로 보냄', () => {
  const out = (id: string, reason: string) => ({ rfqVendorId: id, vendorName: id, reason })
  const list = [
    { excluded: [out('b', '이번에는 제외')], receipts: [] },
    { excluded: [], receipts: [{ ...of({ matched: true }), rfqVendorId: 'a' }] },
    { excluded: [out('a', 'ERP_UNREGISTERED'), out('b', 'ERP_UNREGISTERED'), out('c', 'NO_VALID_QUOTE')], receipts: [{ ...of({ status: 'REJECTED' }), rfqVendorId: 'b' }] },
  ]
  assert.deepEqual(addableOf(list).map((v) => v.rfqVendorId), ['b'])
  assert.match(unaddedOf({ code: 'NETWORK', message: 'x' }), /확인하지 못했어요/)
  assert.match(unaddedOf({ code: 'VENDOR_NOT_REGISTERED', message: 'x' }), /만들지 않았어요/)
})
