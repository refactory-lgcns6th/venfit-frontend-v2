import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mappingOf, mappingRefusedOf } from './codemap.ts'

const base = { tenantCodeMapId: 'm', sourceKey: 'V77', sourceText: '유니진공' }
const candidate = { vendorId: null, termId: null, name: '유니진공', rawText: null, context: null }

test('거래처는 vendorId로, 품목코드는 termId로만 확정함', () => {
  assert.deepEqual(mappingOf({ ...base, mapKind: 'ERP_VENDOR_CODE', candidates: [{ ...candidate, vendorId: 1014 }, candidate] }).options, [{ key: '1014', name: '유니진공', note: '벤핏 업체 번호 1014', body: { vendorId: 1014 } }])
  const item = mappingOf({ ...base, sourceText: null, mapKind: 'ERP_ITEM_CODE', candidates: [{ ...candidate, name: '리프트 핀', termId: 't1', rawText: 'LIFT PIN', context: { a: '석영', b: 3, c: { d: 1 }, e: null } }] })
  assert.equal(item.title, '이름 없음 (V77)')
  assert.deepEqual(item.options, [{ key: 't1', name: '리프트 핀', note: 'LIFT PIN · 석영 · 3', body: { termId: 't1' } }])
  assert.equal(mappingOf({ ...base, mapKind: 'ERP_ITEM_CODE', candidates: [{ ...candidate, termId: 't1', rawText: '유니진공' }] }).options[0].note, '')
  const alike = ['t1', 't2'].map((termId) => ({ ...candidate, termId, context: {} }))
  assert.deepEqual(mappingOf({ ...base, mapKind: 'ERP_ITEM_CODE', candidates: alike }).options.map((o) => o.note), ['벤핏 용어 번호 t1', '벤핏 용어 번호 t2'])
})

test('확정됐는지 모를 때와 거절된 때를 구분함', () => {
  assert.match(mappingRefusedOf({ code: 'NETWORK', message: '' }), /확인하지 못했어요/)
  assert.match(mappingRefusedOf({ code: 'NOT_FOUND', message: '서버 문장' }), /볼 수 없게 된 항목/)
  assert.equal(mappingRefusedOf({ code: 'VALIDATION_FAILED', message: '서버 문장' }), '서버 문장')
})
