import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mirrorOf, type Mirror } from './mirror.ts'

const now = new Date('2026-12-29T03:00:00Z')
const v = (appliedVersion: number | null) => ({ appliedVersion, appliedAt: appliedVersion && '2026-12-29T01:00:00Z' } as Mirror['stores']['aurora'])
const mirror = (more: Partial<Mirror> = {}): Mirror => ({ dataAsOf: '2026-12-28T01:00:00Z', lastSuccessAt: '2026-12-29T01:00:00Z', lastAttemptAt: '2026-12-29T02:00:00Z', stores: { aurora: v(12), neo4j: v(12), elasticsearch: v(12) }, ...more })

test('정상이면 기준 시각과 저장소별 버전만 보여 줌', () => {
  assert.deepEqual(mirrorOf(mirror(), now), {
    title: '업체 데이터 12월 28일 기준', warnings: [],
    rows: [['마지막 성공', '2026년 12월 29일 오전 10:00'], ['마지막 시도', '2026년 12월 29일 오전 11:00'], ...['업체 정보', '제품 관계', '업체 검색'].map((name) => [name, '버전 12\n2026년 12월 29일 오전 10:00'])],
  })
})

test('갱신에 실패한 쪽과 버전이 다른 데이터를 알림', () => {
  assert.deepEqual(mirrorOf(mirror({ failedSide: 'CENTRAL', lastError: 'timeout' }), now).warnings, ['중앙 서버에서 새 데이터를 받지 못했어요.'])
  assert.deepEqual(mirrorOf(mirror({ lastError: 'timeout' }), now).warnings, ['새 데이터를 받지 못했어요.'])
  assert.deepEqual(mirrorOf(mirror({ failedSide: 'LOCAL', stores: { aurora: v(12), neo4j: v(11), elasticsearch: v(null) } }), now).warnings, ['새 데이터를 사내에 반영하지 못했어요.', '제품 관계 데이터는 업체 정보와 버전이 달라요.'])
})

test('어제 성공하고 실패했으면 시각까지 구분됨', () => {
  const [success, attempt] = mirrorOf(mirror({ lastSuccessAt: '2026-12-28T01:00:00Z', lastAttemptAt: '2026-12-28T06:00:00Z' }), now).rows
  assert.deepEqual([success[1], attempt[1]], ['2026년 12월 28일 오전 10:00', '2026년 12월 28일 오후 3:00'])
})

test('한 번도 받지 않았으면 버전이 다르다고 하지 않음', () => {
  const none = mirrorOf(mirror({ dataAsOf: null, lastSuccessAt: null, lastAttemptAt: null, stores: { aurora: v(null), neo4j: v(null), elasticsearch: v(null) } }), now)
  assert.equal(none.title, '아직 받은 업체 데이터가 없어요')
  assert.deepEqual(none.warnings, [])
  assert.ok(none.rows.every(([, text]) => text === '없음'))
})
