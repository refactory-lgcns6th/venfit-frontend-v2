import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amountFrom, barsOf, cellsOf, matchOf, summaryOf, type CompareRow } from './compare.ts'

const row: CompareRow = {
  quoteComparisonRowId: 'r', rfqVendorId: 'rv', vendorName: '동서볼트', quoteId: 'q', inclusion: 'INCLUDED', finalAmount: '182000.00', unitPrice: '1820.00', moq: '100.000', priceTerms: '부가세 별도', validUntil: '2026-12-29',
  expectedArrivalDate: '2027-01-13', arrivalBasis: { kind: 'BUSINESS_DAYS', leadTimeDays: 10 }, meetsRequestedDate: true,
}
const cells = (more: Partial<CompareRow>, today = '2026-12-29') => cellsOf({ ...row, ...more }, 'EA', today)

test('유효한 견적의 금액, 입고일과 계산 근거를 보여 줌', () => {
  assert.deepEqual(cells({}), {
    standing: '유효한 견적', amount: '182,000원', unitPrice: '단가 1,820원', arrival: '2027년 1월 13일', basis: '가정 발주일부터 영업일 10일', meets: '희망 입고일에 맞아요',
    terms: ['최소 주문 100 EA', '가격 부가세 별도', '유효기한 2026년 12월 29일'],
  })
  assert.equal(cells({ arrivalBasis: { kind: 'FIXED_DATE' } }).basis, '업체가 정한 날짜')
  assert.equal(cells({ meetsRequestedDate: false }).meets, '희망 입고일보다 늦어요')
  assert.equal(cells({ meetsRequestedDate: null }).meets, undefined)
  assert.equal(cells({}, '2026-12-30').terms.at(-1), '유효기한 2026년 12월 29일 · 기한이 지났어요')
})

test('확인하지 못한 값과 견적이 없는 업체를 구분하고 이유를 붙임', () => {
  const partial = cells({ inclusion: 'REFERENCE_ONLY', inclusionReason: '최종 금액 미확인', finalAmount: null })
  assert.deepEqual([partial.standing, partial.amount, partial.terms[0]], ['참고만 · 최종 금액 미확인', '확인 안 됨', '최소 주문 100 (단위 확인 안 됨)'])
  const unclear = cells({ inclusion: 'HOLD', expectedArrivalDate: null, arrivalBasis: { kind: 'UNKNOWN', deliveryRaw: '협의' } })
  assert.deepEqual([unclear.arrival, unclear.basis], ['확인 안 됨', '원문: 협의'])
  const silent = cellsOf({ quoteComparisonRowId: 'r', rfqVendorId: 'rv', vendorName: null, inclusion: 'NO_REPLY' }, 'EA', '2026-12-29')
  assert.deepEqual([silent.standing, silent.amount, silent.arrival, silent.terms], ['회신 없음', '-', '-', []])
})

test('유효한 견적 수를 세고, 없으면 참고용임을 알림', () => {
  assert.equal(summaryOf([row, { ...row, inclusion: 'HOLD' }]), '업체 2곳 중 1곳의 견적이 유효해요.')
  assert.match(summaryOf([{ ...row, inclusion: 'REFERENCE_ONLY' }]), /^아직 유효한 견적이 없어요/)
})

test('유효한 견적이 둘 이상일 때만 금액을 막대로 견줌', () => {
  const other = { ...row, rfqVendorId: 'rv2', vendorName: '한빛정밀', finalAmount: '176000.00' }
  assert.deepEqual(barsOf([row, other, { ...row, inclusion: 'REFERENCE_ONLY', finalAmount: '1.00' }]).map(({ name, best, width, text }) => [name, best, width, text]), [['동서볼트', false, 60, '182,000원 · +6,000원'], ['한빛정밀', true, 40, '176,000원 · 최저']])
  assert.deepEqual(barsOf([row, { ...row, rfqVendorId: 'rv2' }]).map((b) => b.width), [40, 40])
  assert.deepEqual(barsOf([row, { ...other, inclusion: 'HOLD' }]), [])
})

test('요청한 품목과 같은 제품으로 본 근거를 보여 줌', () => {
  const checked = (status: string) => ({ fieldStatus: { itemMatch: { status, evidence: '전화로 확인' } }, sourceLocations: {}, finalAmount: null })
  assert.equal(matchOf({ itemMatch: { matched: true, status: 'MATCHED', reason: '규격이 같음' } }), '요청한 품목과 같은 제품으로 봤어요. 근거: 규격이 같음')
  assert.equal(matchOf({ itemMatch: { matched: true, status: 'BUYER_CONFIRMED' } }, checked('BUYER_CONFIRMED')), '담당자가 요청한 품목과 같은 것을 확인했어요. 근거: 전화로 확인')
  assert.equal(matchOf({ itemMatch: { matched: true, status: 'BUYER_CONFIRMED' } }, null), '담당자가 요청한 품목과 같은 것을 확인했어요.')
  assert.equal(matchOf({ itemMatch: { matched: false, status: 'UNMATCHED', reason: '규격이 같음' } }, checked('MISMATCH')), '담당자가 요청한 품목과 다르다고 표시했어요. 근거: 전화로 확인')
  assert.equal(matchOf({ itemMatch: { matched: false, status: 'UNMATCHED', reason: '규격이 다름' } }), '요청한 품목과 같은지 확인 안 됨 · 참고: 규격이 다름')
  const renamed = (status: string) => ({ fieldStatus: { rawItemText: { status, evidence: '전화로 확인' } }, sourceLocations: {}, finalAmount: null })
  assert.equal(matchOf({ itemMatch: { matched: true, status: 'MATCHED' } }, renamed('BUYER_CONFIRMED')), '요청한 품목과 같은 제품으로 봤어요. 근거: 전화로 확인')
  assert.equal(matchOf({ itemMatch: { matched: true, status: 'MATCHED' } }, renamed('VERIFIED')), '요청한 품목과 같은 제품으로 봤어요.')
  assert.equal(matchOf({ quoteId: 'q', itemMatch: null }), '요청한 품목과 같은지 확인 안 됨')
  assert.equal(matchOf({}), undefined)
})

test('비교표의 금액과 같은 금액일 때만 원문 위치를 보여 줌', () => {
  const q = { fieldStatus: {}, sourceLocations: { finalAmount: { pdf: '1쪽 합계' } }, finalAmount: '182000.00' }
  assert.equal(amountFrom(row, q), '위치: PDF 1쪽 합계')
  assert.equal(amountFrom(row, { ...q, finalAmount: '176000.00' }), undefined)
  assert.equal(amountFrom({ finalAmount: null }, { ...q, finalAmount: null }), undefined)
  assert.equal(amountFrom(row, null), undefined)
  assert.equal(amountFrom(row, { ...q, fieldStatus: { finalAmount: { status: 'BUYER_CONFIRMED', evidence: '전화로 확인' } } }), '담당자가 확인한 값이에요. 근거: 전화로 확인') // 읽은 위치는 고치기 전 값의 위치임
})
