import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPacked, isPicked, lackingOf, missingOf, nameOf, packable, packKey, packOf, packShown, resultOf, rowsOf, editOf, qtyOf, relink, saveLine, unsureOf, upToDate, type Draft } from './draft.ts'

test('모르는 항목 이름은 빼고 보여 줌', () => {
  assert.equal(missingOf(['requestedQty', 'somethingNew', 'requestedDeliveryDate']), '수량, 희망 입고일')
})

test('품목이 같은 행도 번호로 구분하고, 품목명을 모르면 원문을 씀', () => {
  assert.equal(nameOf({ lineNo: 1, rawText: '밸브 200개', itemName: '밸브' }), '1. 밸브')
  assert.equal(nameOf({ lineNo: 2, rawText: '밸브 10개', itemName: '밸브' }), '2. 밸브')
  assert.equal(nameOf({ lineNo: 3, rawText: '밸브 10개', itemName: null }), '3. 밸브 10개')
  assert.equal(nameOf(undefined), undefined)
})

test('고른 뒤 다시 확인해야 하는 품목코드는 저장된 것으로 보지 않음', () => {
  const line = { lineStatus: 'READY', erpItemCode: 'V-1', needsReconfirm: ['requestedQty'] }
  assert.deepEqual([isPicked(line, 'V-1'), isPicked(line, 'V-2'), isPicked(line)], [true, false, false])
  assert.equal(isPicked({ ...line, needsReconfirm: ['erpItemCode'] }, 'V-1'), false)
  assert.equal(isPicked({ lineStatus: 'ITEM_UNREGISTERED', erpItemCode: null }), true)
})

test('고른 뒤 보류와 미등록을 등록 수량과 구분함', () => {
  assert.equal(resultOf({ lineStatus: 'READY', erpQty: '1200.500', erpUom: 'EA' }), 'ERP 등록 수량 1,200.5 EA')
  assert.equal(resultOf({ lineStatus: 'NEEDS_ANSWER' }), '')
  assert.match(resultOf({ lineStatus: 'QTY_HOLD', erpQty: '2.000' }), /보류/)
  assert.match(resultOf({ lineStatus: 'ITEM_UNREGISTERED' }), /ERP에 없는 품목/)
  const reasons = ['CONVERSION_UNKNOWN', 'UNIT_UNKNOWN', 'PRECISION_UNKNOWN', 'INEXACT_CONVERSION'].map((holdReason) => resultOf({ lineStatus: 'QTY_HOLD', holdReason }))
  assert.equal(new Set(reasons).size, 4)
  assert.equal(resultOf({ lineStatus: 'QTY_HOLD', holdReason: '모르는 이유' }), reasons[0])
})

test('비었거나 확인하지 못한 항목을 표시하고, 단위가 다르면 두 수량을 모두 보여 줌', () => {
  const line = { purchaseRequestLineId: 'l', lineNo: 1, rawText: '볼트 10박스', itemName: '육각볼트', specs: 'M8', erpItemCode: 'V-1', lineStatus: 'READY', requestedQty: '10.000', requestedUom: 'BOX', erpQty: '2000.500', erpUom: 'EA', requestedDeliveryDate: '2027-01-15', missingFields: [] }
  const rows = rowsOf(line)
  assert.equal(rows.find((r) => r.label === '수량')!.value, '요청 10 BOX → ERP 등록 2,000.5 EA')
  assert.equal(rows.find((r) => r.label === '희망 입고일')!.value, '2027년 1월 15일')
  assert.ok(rows.every((r) => !r.check))
  const qty = (kind: string, more = {}) => rowsOf({ ...line, conversionEvidence: { kind, fromUnit: 'BOX', toUnit: 'EA', conversionFactor: '200.050' }, ...more }).find((r) => r.label === '수량')!.value
  assert.equal(qty('ERP_PACK'), '요청 10 BOX → ERP 등록 2,000.5 EA (1 BOX = 200.05 EA · ERP 포장 기준)')
  assert.equal(qty('REQUESTER_ANSWER'), '요청 10 BOX → ERP 등록 2,000.5 EA (1 BOX = 200.05 EA · 직접 적은 수량)')
  assert.equal(qty('NEW_KIND'), '요청 10 BOX → ERP 등록 2,000.5 EA (1 BOX = 200.05 EA)')
  assert.equal(qty('ERP_PACK', { erpQty: '10.000', erpUom: 'BOX' }), '10 BOX') // 단위가 같으면 환산하지 않음
  const checks = rowsOf({ ...line, erpItemCode: null, requestedDeliveryDate: null, missingFields: ['requestedUom'] }).filter((r) => r.check).map((r) => r.label)
  assert.deepEqual(checks, ['품목코드', '수량', '희망 입고일'])
  assert.deepEqual(rowsOf({ ...line, needsReconfirm: ['specs', 'requestedUom'] }).filter((r) => r.check).map((r) => r.label), ['규격', '수량'])
  const noSpecs = (missingFields: string[]) => rowsOf({ ...line, specs: null, missingFields }).find((r) => r.label === '규격')
  assert.deepEqual([noSpecs([]), noSpecs(['specs'])], [{ label: '규격', value: '없음', check: false }, { label: '규격', value: '', check: true }])
})

test('저장한 품목은 바로 앞 버전에만 합치고, 그 뒤로 오래된 초안은 보여 주지 않음', () => {
  const line = { lineNo: 1, rawText: '볼트', itemName: '볼트', erpItemCode: null, lineStatus: 'QTY_HOLD', holdReason: 'UNIT_UNKNOWN', erpQty: '1.000' }
  const draft: Draft = { purchaseRequestId: 'p', versionNo: 2, status: 'ANSWER_WAIT', lines: [{ ...line, purchaseRequestLineId: 'a' }, { ...line, purchaseRequestLineId: 'b' }] }
  const saved = { versionNo: 3, line: { erpItemCode: 'V-1', lineStatus: 'READY' } }
  const next = saveLine(draft, 2, 'a', saved)
  assert.deepEqual([next.versionNo, next.lines[0].erpItemCode, next.lines[0].erpQty, next.lines[0].holdReason, next.lines[1]], [3, 'V-1', null, null, draft.lines[1]])
  assert.equal(upToDate(next, 3), next)
  // 버전 2를 못 읽은 채 1을 들고 있던 경우
  assert.equal(upToDate(saveLine({ ...draft, versionNo: 1 }, 2, 'a', saved), 3), undefined)
})

test('품목을 고르면 품목코드만 남은 답에서 빼고, 수량을 고친 응답의 재확인은 그대로 둠', () => {
  const line = { purchaseRequestLineId: 'a', lineNo: 1, rawText: '볼트', itemName: '볼트', erpItemCode: 'V-1', lineStatus: 'NEEDS_ANSWER', missingFields: ['erpItemCode', 'requestedDeliveryDate'], needsReconfirm: ['specs', 'erpItemCode'] }
  const after = (saved: object) => { const { missingFields, needsReconfirm } = saveLine({ purchaseRequestId: 'p', versionNo: 2, status: 'ANSWER_WAIT', lines: [line] }, 2, 'a', { versionNo: 3, line: saved }).lines[0]; return [missingFields, needsReconfirm] }
  assert.deepEqual(after({ erpItemCode: 'V-1', lineStatus: 'NEEDS_ANSWER' }), [['requestedDeliveryDate'], ['specs']])
  assert.deepEqual(after({ requestedQty: '7.000', missingFields: [], needsReconfirm: ['erpItemCode'] }), [[], ['erpItemCode']])
})

test('환산 근거가 없는 보류에만 포장당 수량을 받고, 적은 값을 소수 3자리로 바꿔 보냄', () => {
  const line = { lineStatus: 'QTY_HOLD', holdReason: 'CONVERSION_UNKNOWN', requestedQty: '3.000', requestedUom: 'BOX' }
  assert.equal(packable(line), true)
  assert.match(resultOf(line), /BOX.*포장당 수량/)
  for (const other of [{ holdReason: 'UNIT_UNKNOWN' }, { holdReason: 'PRECISION_UNKNOWN' }, { holdReason: 'INEXACT_CONVERSION' }, { lineStatus: 'READY' }, { requestedQty: null }, { requestedUom: null }]) assert.equal(packable({ ...line, ...other }), false, JSON.stringify(other))
  assert.deepEqual(packOf({ quantityPerUnit: ' 1,200.5 ', unit: ' EA ' }), { pack: { quantityPerUnit: '1200.500', unit: 'EA' } })
  for (const quantityPerUnit of ['', '0', '-1', '1.2345', '백']) assert.deepEqual(packOf({ quantityPerUnit, unit: 'EA' }), { wrong: 'quantityPerUnit' }, quantityPerUnit)
  assert.deepEqual(packOf({ quantityPerUnit: '100', unit: ' ' }), { wrong: 'unit' })
})

test('적던 포장당 수량은 품목이나 요청 단위가 바뀌면 쓰지 않고, 손대지 않은 단위는 고른 품목을 따름', () => {
  const line = { purchaseRequestLineId: 'a', erpItemCode: 'B-1', requestedUom: 'BOX' }, items = [{ itemCode: 'B-1', standardName: '볼트', spec: null, orderUnit: 'EA' }]
  assert.equal(packKey({ ...line }), packKey(line))
  for (const other of [{ purchaseRequestLineId: 'b' }, { erpItemCode: 'B-2' }, { requestedUom: 'PALLET' }]) assert.notEqual(packKey({ ...line, ...other }), packKey(line))
  assert.deepEqual(packShown(line), { quantityPerUnit: '', unit: '' })
  assert.deepEqual(packShown(line, { quantityPerUnit: '100' }, items), { quantityPerUnit: '100', unit: 'EA' })
  assert.deepEqual(packShown(line, { unit: '' }, items), { quantityPerUnit: '', unit: '' })
})

test('ERP 포장 기준이나 다른 값으로 환산된 것은 적은 포장당 수량이 저장된 것으로 보지 않음', () => {
  const pack = { quantityPerUnit: '100.000', unit: 'EA' }, saved = { kind: 'REQUESTER_ANSWER', fromUnit: 'BOX', toUnit: 'EA', conversionFactor: '100.000' }
  assert.equal(isPacked({ conversionEvidence: saved }, pack), true)
  for (const e of [undefined, null, { ...saved, kind: 'ERP_PACK' }, { ...saved, toUnit: 'KG' }, { ...saved, conversionFactor: '10.000' }]) assert.equal(isPacked({ conversionEvidence: e }, pack), false)
})

test('삭제한 품목만 초안에서 뺌', () => {
  const line = { lineNo: 1, rawText: '볼트', itemName: '볼트', erpItemCode: null, lineStatus: 'READY' }
  const draft: Draft = { purchaseRequestId: 'p', versionNo: 2, status: 'CONFIRM_WAIT', lines: [{ ...line, purchaseRequestLineId: 'a' }, { ...line, purchaseRequestLineId: 'b' }] }
  const next = saveLine(draft, 2, 'a', { versionNo: 3 })
  assert.deepEqual([next.versionNo, next.lines], [3, [draft.lines[1]]])
})

test('수량을 소수 3자리 문자열로 바꾸고, 수량으로 읽을 수 없으면 받지 않음', () => {
  assert.deepEqual(['200', '1,500', '0.5', '007', '12.345'].map(qtyOf), ['200.000', '1500.000', '0.500', '7.000', '12.345'])
  for (const text of ['', '0', '0.000', '-1', '1,5', '1.2345', '2박스', '1e3']) assert.equal(qtyOf(text), undefined, text)
})

test('바꾼 항목만 담고, 있던 값을 비우면 저장하지 않음', () => {
  const line = { requestedQty: '200.000', requestedUom: 'EA', requestedDeliveryDate: null }
  assert.deepEqual(editOf(line, {}), { body: {} })
  assert.deepEqual(editOf(line, { requestedQty: '200.0', requestedUom: ' EA ', requestedDeliveryDate: '' }), { body: {} })
  assert.deepEqual(editOf(line, { requestedQty: '1,000', requestedUom: 'EA', requestedDeliveryDate: '2027-01-15' }), { body: { requestedQty: '1000.000', requestedDeliveryDate: '2027-01-15' } })
  assert.deepEqual(editOf(line, { requestedUom: ' ' }), { wrong: 'requestedUom' })
  assert.deepEqual(editOf(line, { requestedQty: '0' }), { wrong: 'requestedQty' })
})

test('등록이 거절되면 품목마다 빠진 항목의 이름을 보여 주고, 모르는 품목과 항목은 뺌', () => {
  const line = { rawText: '볼트', itemName: '볼트', erpItemCode: null, lineStatus: 'READY' }
  const draft: Draft = { purchaseRequestId: 'p', versionNo: 1, status: 'CONFIRM_WAIT', lines: [{ ...line, lineNo: 1, purchaseRequestLineId: 'a' }, { ...line, lineNo: 2, purchaseRequestLineId: 'b' }] }
  assert.deepEqual(lackingOf(draft, [{ field: 'specs', lineId: 'a' }, { field: 'erpItemCode', lineId: 'a' }, { field: 'newField', lineId: 'b' }, { field: 'specs', lineId: '삭제한 품목' }, { field: 'confirmedVersionNo' }]), ['1. 볼트: 규격, 품목코드'])
  assert.deepEqual(lackingOf(draft, []), [])
})

test('다시 확인해야 하는 항목은 바꾸지 않아도 담고, 비어 있거나 고칠 수 없는 항목은 담지 않음', () => {
  const line = { requestedQty: '100.000', requestedUom: 'EA', requestedDeliveryDate: null, needsReconfirm: ['requestedQty', 'requestedDeliveryDate', 'erpItemCode'] }
  assert.deepEqual(unsureOf(line), ['requestedQty'])
  assert.deepEqual(editOf(line, {}), { body: { requestedQty: '100.000' } })
  assert.deepEqual(editOf(line, { requestedUom: 'BOX' }), { body: { requestedQty: '100.000', requestedUom: 'BOX' } })
  assert.deepEqual(editOf(line, { requestedQty: '' }), { wrong: 'requestedQty' })
  assert.deepEqual(editOf({ ...line, requestedDeliveryDate: '2027-01-15' }, {}), { body: { requestedQty: '100.000', requestedDeliveryDate: '2027-01-15' } })
})

test('보낸 값과 비교하면 이미 저장된 것과 그사이 바뀐 것을 구분함', () => {
  const sent = { requestedQty: '100.000' }
  const line = { requestedQty: '100.000', requestedUom: 'EA', requestedDeliveryDate: null, needsReconfirm: [] as string[] }
  assert.deepEqual(editOf(line, sent), { body: {} }) // 저장됐는데 응답만 못 받음
  assert.deepEqual(editOf({ ...line, needsReconfirm: ['requestedQty'] }, sent), { body: sent }) // 아직 확인되지 않음
  assert.deepEqual(editOf({ ...line, requestedQty: '200.000' }, sent), { body: sent }) // 다른 창에서 수량을 바꿈
})

test('다시 불러와도 이 화면에서 본 초안이 남음', () => {
  const message = (chatMessageId: string, role: string) => ({ chatMessageId, role, content: chatMessageId }) as Parameters<typeof relink>[0][number]
  const at = (...all: Parameters<typeof relink>[0]) => relink(all, ['d1', 'd2']).map((l) => [l.id, l.from, l.drafts])
  assert.deepEqual(at(message('a', 'USER'), message('b', 'ASSISTANT'), message('c', 'USER')), [['a', 'user', undefined], ['b', 'venfit', ['d1', 'd2']], ['c', 'user', undefined]])
  assert.deepEqual(at(message('a', 'USER')), [['a', 'user', undefined], ['drafts', 'venfit', ['d1', 'd2']]])
  assert.equal(relink([message('a', 'USER')], []).length, 1)
})

test('다시 불러와도 이 화면에서 본 동의 질문이 물은 답변에 남음', () => {
  const message = (turnId: string, role: string) => ({ chatMessageId: turnId + role, turnId, role, content: '' }) as Parameters<typeof relink>[0][number]
  const asked = { turnId: 't1', includedLines: [], excludedServices: [] }
  const lines = relink([message('t1', 'USER'), message('t1', 'ASSISTANT'), message('t2', 'USER'), message('t2', 'ASSISTANT')], [], [asked])
  assert.deepEqual(lines.map((l) => l.consent), [undefined, asked, undefined, undefined])
  assert.deepEqual(relink([message('t1', 'USER')], [], [asked]).map((l) => l.consent), [undefined, asked]) // 답변이 아직 저장되지 않음
  const next = { ...asked, turnId: 't2' }
  assert.deepEqual(relink([message('t1', 'USER'), message('t2', 'USER'), message('t2', 'ASSISTANT')], [], [asked, next]).map((l) => l.consent), [undefined, asked, undefined, next]) // 저장되지 않은 질문이 새 질문보다 아래로 가지 않음
  const hold = { type: 'HOLD' as const, target: 'a', scope: 'LINE' as const, at: 1, turnId: 't1' }
  assert.deepEqual(relink([message('t1', 'USER'), message('t1', 'ASSISTANT'), message('t2', 'USER'), message('t2', 'ASSISTANT')], [], [], [hold]).map((l) => l.holds), [undefined, [hold], undefined, undefined])
  assert.deepEqual(relink([message('t1', 'USER')], [], [], [hold]).map((l) => l.holds), [undefined, [hold]])
})
