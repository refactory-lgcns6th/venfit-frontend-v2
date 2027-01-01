import assert from 'node:assert/strict'
import { test } from 'node:test'
import { specsOf, specValueOf, whenOf } from './format.ts'

test('날짜는 한국 시간으로 나눔', () => {
  const now = new Date('2026-12-26T16:00:00Z') // 한국 27일 새벽 1시
  assert.match(whenOf('2026-12-26T15:30:00Z', now), /12:30/)
  assert.equal(whenOf('2026-12-26T14:30:00Z', now), '12월 26일')
  assert.match(whenOf('2025-12-26T14:30:00Z', now), /2025/)
})

test('스펙 값은 범위, 분류, 단일 값을 구분해 보여 줌', () => {
  assert.equal(specValueOf({ specName: '압력', minValue: 1, maxValue: 20, unit: 'bar' }), '1bar 이상 20bar 이하')
  assert.equal(specValueOf({ specName: '호칭', categorical: 'M8' }), 'M8')
  assert.equal(specValueOf({ specName: '길이', value: 0, unit: 'mm' }), '0mm')
  assert.equal(specValueOf({ specName: '길이', unit: 'mm' }), '값 없음')
})

test('규격은 명세의 모양이면 읽기 쉽게, 아니면 받은 그대로 보여 줌', () => {
  assert.equal(specsOf({ category: ['베어링'], specList: [{ specName: '내경', unit: 'mm', value: 20 }, { specName: '재질', categorical: 'SUS304' }] }), '내경 20mm · 재질 SUS304')
  assert.equal(specsOf([{ name: '규격', value: 'M8' }]), '[{"name":"규격","value":"M8"}]')
  for (const empty of [null, undefined, '', [], {}, { category: [], specList: [] }]) assert.equal(specsOf(empty), '')
})
