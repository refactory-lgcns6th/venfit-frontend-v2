import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alreadyMarked, askableOf, comparedOf, fixable, gathered, isRead, isReading, lackOf, lockedOf, onlyConfirm, patchOf, pickableOf, rowsOf, settleable, standingOf, titleOf, type Quote } from './quote.ts'

const quote: Quote = {
  quoteId: 'q', rfqVendorId: 'rv', versionNo: 1, relation: 'ORIGINAL', convertStatus: 'CONVERTED', status: 'VALID', isLatest: true, isFirstValid: false, sourceSelectionRequired: false, sourceCandidates: [],
  rawItemText: '육각볼트 M8', quotedQty: '100.000', uom: 'EA', finalAmount: '182000.00', leadTimeDays: 10, leadTimeBasis: 'BUSINESS_DAYS', priceTerms: '부가세 별도', paymentTerms: '월말 현금',
  fieldStatus: {}, sourceLocations: {}, missingFields: [], mismatches: [],
}
const row = (more: Partial<Quote>, label: string, today = '2026-12-29') => rowsOf({ ...quote, ...more }, today).find((r) => r.label === label)

test('유효한 견적과 쓸 수 없는 견적을 이유와 함께 구분함', () => {
  assert.equal(standingOf(quote), '최종 금액과 납기를 확인한 유효한 견적이에요.')
  assert.equal(standingOf({ ...quote, isLatest: false }), '유효한 견적이지만 최신 견적으로 정해지지 않았어요.')
  assert.equal(standingOf({ ...quote, status: 'INCOMPLETE', missingFields: ['finalAmount', 'delivery', 'delivery'] }), '아직 유효한 견적이 아니에요. 확인이 필요한 항목: 최종 금액, 납기')
  assert.equal(standingOf({ ...quote, status: 'INCOMPLETE', missingFields: null }), '아직 유효한 견적이 아니에요. 수량과 단위가 요청한 것과 같은지 확인해 주세요.')
  assert.equal(standingOf({ ...quote, status: 'REVIEWING', convertStatus: 'PENDING', sourceSelectionRequired: true }), 'PDF가 여러 개라 어느 것이 견적서인지 정해야 읽을 수 있어요.')
  assert.equal(standingOf({ ...quote, status: 'REVIEWING', convertStatus: 'BLOCKED' }), '첨부가 막혀 견적을 읽지 않았어요.')
  assert.equal(standingOf({ ...quote, status: 'SUPERSEDED' }), '이전 견적이에요. 비교와 ERP 전송에 쓰지 않아요.')
  assert.equal(new Set(['VALID', 'SUPERSEDED', 'VERSION_CONFIRM_WAIT', 'EXTRACT_FAILED', 'REVIEWING', 'INCOMPLETE'].map((status) => standingOf({ ...quote, status }))).size, 6)
  assert.equal(titleOf({ versionNo: 2, relation: 'REVISED' }), '수정 견적 · 2번째')
})

test('읽지 못한 견적이 있어도 읽은 견적은 보여 줌', () => {
  const [a, b, a2] = [{ ...quote, quoteId: 'a' }, { ...quote, quoteId: 'b', versionNo: 2 }, { ...quote, quoteId: 'a', status: 'SUPERSEDED' }]
  assert.deepEqual(gathered(['a', 'b'], [a, b]), [b, a])
  assert.deepEqual(gathered(['a', 'b'], [a]), [a])
  assert.deepEqual(gathered(['a', 'b'], [a2], [b, a]), [b, a2])
  assert.deepEqual(gathered(['a'], [b]), [])
})

test('확인하지 못한 값은 남기고, 견적서에 없어도 되는 값은 뺌', () => {
  assert.equal(row({}, '최종 금액')?.value, '182,000원')
  assert.equal(row({ finalAmount: null }, '최종 금액')?.value, '확인 안 됨')
  assert.equal(row({}, '납기')?.value, '10일 (영업일)')
  assert.equal(row({ deliveryDate: '2027-01-15', leadTimeDays: null }, '납기')?.value, '2027년 1월 15일')
  assert.deepEqual(row({ leadTimeDays: null, deliveryRaw: '협의' }, '납기'), { label: '납기', value: '확인 안 됨', notes: ['원문: 협의'] })
  assert.equal(row({}, '단가'), undefined)
  assert.equal(row({ fieldStatus: { unitPrice: { status: 'UNVERIFIED' } } }, '단가')?.value, '확인 안 됨')
  for (const leadTimeBasis of [null, 'UNKNOWN']) assert.equal(row({ leadTimeBasis }, '납기')?.value, '10일 (영업일인지 달력일인지 확인 안 됨)')
})

test('본문과 PDF가 다르면 고르지 않고 양쪽 값과 위치를 보임', () => {
  const mismatches = [{ name: 'finalAmount', mailValue: '205000.00', mailLocation: '4번째 줄', pdfValue: '208000.00', pdfLocation: null }]
  assert.deepEqual(row({ finalAmount: null, mismatches }, '최종 금액'), { label: '최종 금액', value: '본문과 PDF가 달라요', notes: ['메일 본문: 205,000원 (4번째 줄)', 'PDF: 208,000원'] })
  assert.equal(row({ mismatches: [{ ...mismatches[0]!, name: 'unitPrice' }] }, '단가')?.value, '본문과 PDF가 달라요')
})

test('묶인 값은 다른 항목에만 이름을 붙이고, 확인된 값은 남김', () => {
  const unlike = (name: string, mailValue: string, pdfValue: string) => ({ name, mailValue, mailLocation: null, pdfValue, pdfLocation: null })
  assert.deepEqual(row({ leadTimeBasis: null, mismatches: [unlike('leadTimeBasis', 'BUSINESS_DAYS', 'CALENDAR_DAYS')] }, '납기'), { label: '납기', value: '10일 (영업일인지 달력일인지 확인 안 됨)', notes: ['영업일·달력일: 본문과 PDF가 달라요', '메일 본문: 영업일', 'PDF: 달력일'] })
  assert.deepEqual(row({ leadTimeDays: null, mismatches: [unlike('deliveryDate', '2027-01-15', '10')] }, '납기'), { label: '납기', value: '본문과 PDF가 달라요', notes: ['납기일: 본문과 PDF가 달라요', '메일 본문: 2027년 1월 15일', 'PDF: 10일'] })
  assert.deepEqual(row({ mismatches: [unlike('deliveryRaw', '협의', '추후 안내')] }, '납기')?.notes, ['납기 원문: 본문과 PDF가 달라요', '메일 본문: 협의', 'PDF: 추후 안내'])
  assert.deepEqual(row({ mismatches: [{ ...unlike('deliveryRaw', '협의', '추후 안내'), mailLocation: 'mail:L3', pdfLocation: 'pdf:L8' }] }, '납기')?.notes, ['납기 원문: 본문과 PDF가 달라요', '메일 본문: 협의 (본문 3번째 줄)', 'PDF: 추후 안내 (변환본 8번째 줄)'])
  assert.equal(row({ uom: null, mismatches: [unlike('uom', 'EA', 'BOX')] }, '수량')?.value, '100')
  assert.deepEqual(row({ deliveryDate: '2027-01-15', leadTimeDays: null, fieldStatus: { leadTimeDays: { status: 'UNVERIFIED' } } }, '납기')?.notes, ['납기 일수: 확인 안 됨'])
})

test('기한이 지난 견적과 담당자가 확인한 값, 원문 위치를 알림', () => {
  assert.deepEqual(row({ validUntil: '2026-12-28' }, '유효기한')?.notes, ['기한이 지났어요.'])
  assert.deepEqual(row({ validUntil: '2026-12-29' }, '유효기한')?.notes, [])
  assert.deepEqual(row({ fieldStatus: { finalAmount: { status: 'BUYER_CONFIRMED' } }, sourceLocations: { finalAmount: { mail: '3번째 줄', pdf: '1쪽' } } }, '최종 금액')?.notes, ['담당자가 확인한 값이에요.', '위치: 본문 3번째 줄, PDF 1쪽'])
  assert.deepEqual(row({ sourceLocations: { finalAmount: '1쪽' } }, '최종 금액')?.notes, ['위치: 1쪽'])
  assert.deepEqual(row({ sourceLocations: { finalAmount: 'pdf:L8' } }, '최종 금액')?.notes, ['위치: 변환본 8번째 줄'])
  assert.deepEqual(row({ sourceLocations: { finalAmount: { mail: 'mail:L3', pdf: 'pdf:L8' } } }, '최종 금액')?.notes, ['위치: 본문 3번째 줄, 변환본 8번째 줄'])
})

test('담당자가 확인하거나 맞지 않다고 표시한 값은 근거와 함께 보임', () => {
  const marked = (name: string) => ({ mismatches: [{ name, mailValue: null, mailLocation: null, pdfValue: null, pdfLocation: null }], fieldStatus: { [name]: { status: 'MISMATCH', evidence: '전화로 확인' } } })
  assert.deepEqual(row({ finalAmount: null, ...marked('finalAmount') }, '최종 금액'), { label: '최종 금액', value: '확인 안 됨', notes: ['담당자가 맞지 않는 값으로 표시했어요. 근거: 전화로 확인'] })
  assert.deepEqual(row(marked('itemMatch'), '품목'), { label: '품목', value: '육각볼트 M8', notes: ['품목 일치: 담당자가 맞지 않는 값으로 표시했어요. 근거: 전화로 확인'] })
  assert.equal(row(marked('unitPrice'), '단가')?.value, '확인 안 됨')
  // 납기일을 확인하면 비운 납기 일수는 더 확인할 것이 아님
  assert.deepEqual(row({ deliveryDate: '2027-01-15', leadTimeDays: null, fieldStatus: { deliveryDate: { status: 'BUYER_CONFIRMED', evidence: '메일' }, leadTimeDays: { status: 'UNVERIFIED' } } }, '납기')?.notes, ['납기일: 담당자가 확인한 값이에요. 근거: 메일'])
  for (const name of ['leadTimeDays', 'leadTimeBasis']) assert.deepEqual(row({ fieldStatus: { [name]: { status: 'BUYER_CONFIRMED' }, deliveryDate: { status: 'UNVERIFIED' } } }, '납기')?.notes.filter((n) => /확인 안 됨/.test(n)), [])
  // 일수 없이 기준만 확인하면 납기는 아직 정해지지 않음
  assert.ok(row({ deliveryDate: '2027-01-15', leadTimeDays: null, fieldStatus: { leadTimeBasis: { status: 'BUYER_CONFIRMED' }, leadTimeDays: { status: 'UNVERIFIED' } } }, '납기')?.notes.includes('납기 일수: 확인 안 됨'))
})

test('읽는 중인 견적만 다시 확인함', () => {
  assert.deepEqual(['VALID', 'REVIEWING', 'EXTRACT_FAILED'].map((status) => isRead({ status })), [true, false, false])
  assert.deepEqual(['VALID', 'REVIEWING', 'EXTRACT_FAILED'].map((status) => isReading({ ...quote, status })), [false, true, false])
  const reading = { ...quote, status: 'REVIEWING', sourceDocId: null } // 본문으로만 온 견적
  assert.equal(isReading(reading), true)
  assert.equal(isReading({ ...reading, sourceSelectionRequired: true }), false)
  assert.equal(isReading({ ...reading, convertStatus: 'BLOCKED' }), false)
})

test('읽지 못한 견적은 첨부가 있는지에 따라 볼 곳을 알림', () => {
  const failed = { ...quote, status: 'EXTRACT_FAILED' }
  assert.match(standingOf({ ...failed, sourceCandidates: [{ rawDocId: 'a', name: '견적서.pdf' }] }), /첨부를 직접/)
  assert.match(standingOf(failed), /회신 본문을 직접/)
})

test('고칠 값과 근거가 모두 있어야 저장하고, 맞지 않다고 표시할 때는 값을 보내지 않음', () => {
  const fix = { name: 'finalAmount', status: 'BUYER_CONFIRMED' as const, value: ' 180,000 ', evidence: ' 전화로 확인 ' }
  assert.equal(lackOf(fix), undefined)
  assert.match(lackOf({ ...fix, name: '' })!, /항목/)
  assert.match(lackOf({ ...fix, status: undefined })!, /골라/)
  assert.match(lackOf({ ...fix, value: ' ' })!, /값/)
  assert.match(lackOf({ ...fix, evidence: ' ' })!, /근거/)
  assert.equal(lackOf({ ...fix, status: 'MISMATCH', value: '' }), undefined)
  assert.deepEqual(patchOf(fix), { fields: [{ name: 'finalAmount', status: 'BUYER_CONFIRMED', value: '180,000', evidence: '전화로 확인' }] })
  assert.deepEqual(patchOf({ ...fix, status: 'MISMATCH' }), { fields: [{ name: 'finalAmount', status: 'MISMATCH', evidence: '전화로 확인' }] })
  assert.equal(patchOf({ ...fix, name: 'itemMatch', value: '' }).fields[0]!.value, true)
})

test('읽은 견적과 본문으로만 온 읽지 못한 견적의 값을 고칠 수 있음', () => {
  assert.deepEqual(['VALID', 'INCOMPLETE', 'VERSION_CONFIRM_WAIT', 'SUPERSEDED', 'REVIEWING', 'EXTRACT_FAILED'].map((status) => fixable({ ...quote, status, sourceDocId: 'a' })), [true, true, true, false, false, false])
  const failed = { ...quote, status: 'EXTRACT_FAILED', sourceDocId: null }
  assert.equal(fixable(failed), true)
  assert.equal(fixable({ ...failed, sourceCandidates: [{ rawDocId: 'a', name: '견적서.pdf' }] }), false)
  assert.equal(fixable({ ...failed, convertStatus: 'BLOCKED' }), false)
})

test('바꿀 수 없는 견적이면 이유를 알림', () => {
  assert.equal(lockedOf({ code: 'ALREADY_SELECTED', message: 'x' }, '값을'), '업체를 이미 선정한 품목이라 값을 바꿀 수 없어요.')
  assert.equal(lockedOf({ code: 'VENDOR_NOT_ELIGIBLE', message: '제외된 업체입니다.' }, '값을'), '제외된 업체입니다.')
})

test('이미 다르다고 나온 값은 확인만 받고, 맞지 않다고 고른 답을 확인으로 바꾸지 않음', () => {
  const fix = { name: 'unitPrice', value: '', evidence: '전화' }
  const unlike = { ...quote, mismatches: [{ name: 'unitPrice', mailValue: null, mailLocation: null, pdfValue: null, pdfLocation: null }] }
  assert.deepEqual([onlyConfirm(quote, fix), onlyConfirm(unlike, fix), onlyConfirm({ ...quote, status: 'EXTRACT_FAILED' }, fix)], [false, true, true])
  assert.equal(onlyConfirm(unlike, { ...fix, status: 'MISMATCH' }), false)
  assert.deepEqual([quote, unlike].map((q) => alreadyMarked(q, { ...fix, status: 'MISMATCH' })), [false, true])
  assert.equal(alreadyMarked(unlike, { ...fix, status: 'BUYER_CONFIRMED' }), false)
})

test('견적서로 고를 수 있는 PDF만 보이고, 읽지 못한 견적은 같은 PDF로도 다시 읽음', () => {
  const sourceCandidates = [{ rawDocId: 'a', name: '견적서.pdf' }, { rawDocId: 'b', name: '카탈로그.pdf' }]
  const pick = (more: Partial<Quote>) => pickableOf({ ...quote, sourceCandidates, ...more }).map((c) => c.rawDocId)
  assert.deepEqual(pick({ status: 'REVIEWING', sourceDocId: null }), ['a', 'b'])
  assert.deepEqual(pick({ sourceDocId: 'a' }), ['b'])
  assert.deepEqual(pick({ status: 'EXTRACT_FAILED', sourceDocId: 'a' }), ['a', 'b'])
  assert.deepEqual(pick({ status: 'SUPERSEDED', sourceDocId: 'a' }), [])
})

test('읽지 못했거나 이전 견적이 된 것은 최신으로 정할 수 없음', () => {
  assert.deepEqual(['VERSION_CONFIRM_WAIT', 'VALID', 'INCOMPLETE', 'REVIEWING', 'EXTRACT_FAILED', 'SUPERSEDED'].filter((status) => settleable({ status })), ['VERSION_CONFIRM_WAIT', 'VALID', 'INCOMPLETE'])
})

test('기한 후 견적은 최신이 됐거나 최신을 정해야 할 때만 비교에 들어간 것으로 봄', () => {
  assert.equal(comparedOf({ status: 'VALID', isLatest: true }), true)
  assert.equal(comparedOf({ status: 'VERSION_CONFIRM_WAIT', isLatest: false }), true)
  assert.equal(comparedOf({ status: 'VALID', isLatest: false }), false)
  assert.equal(comparedOf({ status: 'INCOMPLETE', isLatest: false }), false)
})

test('빠졌거나 확인되지 않은 항목만 업체에 다시 묻고, 꼭 필요한 항목을 먼저 골라 둠', () => {
  const names = (more: Partial<Quote>) => askableOf({ ...quote, unitPrice: '1820.00', moq: '1.000', validUntil: '2027-01-31', vendorQuoteNo: 'Q-1', ...more }).map((a) => a.name + (a.needed ? '!' : ''))
  assert.deepEqual(names({}), [])
  assert.deepEqual(names({ validUntil: null }), ['validUntil'])
  assert.deepEqual(names({ leadTimeDays: null, leadTimeBasis: null, finalAmount: null, missingFields: ['finalAmount', 'delivery'] }), ['finalAmount!', 'deliveryDate!'])
  assert.deepEqual(names({ leadTimeBasis: 'UNKNOWN', missingFields: ['leadTimeBasis'], fieldStatus: { moq: { status: 'UNVERIFIED' } } }), ['leadTimeBasis!', 'moq'])
  assert.deepEqual(names({ mismatches: [{ name: 'quotedQty', mailValue: '100', mailLocation: null, pdfValue: '10', pdfLocation: null }] }), ['quotedQty!'])
})

test('납기일과 납기 일수 가운데 하나를 확인했으면 비워 둔 쪽은 묻지 않음', () => {
  const unsure = { status: 'UNVERIFIED' }
  const names = (more: Partial<Quote>) => askableOf({ ...quote, unitPrice: '1820.00', moq: '1.000', validUntil: '2027-01-31', vendorQuoteNo: 'Q-1', ...more }).map((a) => a.name)
  assert.deepEqual(names({ deliveryDate: '2027-01-08', leadTimeDays: null, leadTimeBasis: null, fieldStatus: { leadTimeDays: unsure, leadTimeBasis: unsure } }), [])
  assert.deepEqual(names({ deliveryDate: null, leadTimeDays: 10, leadTimeBasis: 'BUSINESS_DAYS', fieldStatus: { deliveryDate: unsure } }), [])
  assert.deepEqual(names({ deliveryDate: null, leadTimeDays: 10, leadTimeBasis: 'BUSINESS_DAYS', fieldStatus: { leadTimeDays: unsure } }), ['leadTimeDays']) // 적혀 있지만 확인되지 않음
  assert.deepEqual(names({ deliveryDate: null, leadTimeDays: 0, leadTimeBasis: 'CALENDAR_DAYS', fieldStatus: { leadTimeDays: unsure } }), ['leadTimeDays']) // 당일 납품
  assert.deepEqual(names({ deliveryDate: null, leadTimeDays: 0, leadTimeBasis: 'CALENDAR_DAYS', fieldStatus: { deliveryDate: unsure } }), [])
})
