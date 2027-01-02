import assert from 'node:assert/strict'
import { test } from 'node:test'
import { missedStage, ofDraft, ofLine, progressOf, stagesOf } from './stages.ts'

const done = (status: string, stage: string | null = null) => stagesOf({ status, stage })?.done

test('등록한 뒤에는 끝난 단계의 다음이 지금 단계임', () => {
  assert.deepEqual([null, 'RECOMMEND', 'RFQ', 'REPLY', 'COMPARE', 'ERP_TRANSFER'].map((stage) => done('REGISTERED', stage)), [0, 1, 2, 3, 4, 5])
  assert.equal(stagesOf({ status: 'REGISTERED', stage: 'RFQ' })!.steps[2], '업체 회신')
})

test('등록하기 전에는 초안의 상태로 단계를 정함', () => {
  assert.deepEqual(['DRAFTING', 'ANSWER_WAIT', 'CONFIRM_WAIT', 'CORRECTION_WAIT', 'SUBMITTING', 'RESULT_WAIT'].map((s) => done(s)), [0, 0, 1, 1, 2, 2])
})

test('등록한 뒤 구매 단계를 읽기 전에는 등록이 끝난 것까지만 보임', () => {
  assert.deepEqual(stagesOf({ status: 'REGISTERED' }), { steps: ['요청 정리', '등록 확인', 'ERP 등록'], done: 3 })
})

test('초안을 다시 읽지 못하면 마지막으로 읽은 때를 함께 보이고, 끝난 상태는 그대로 둠', () => {
  const at = '2027-01-02T03:00:00Z'
  assert.equal(ofDraft(undefined, 'UNKNOWN', at), undefined)
  assert.deepEqual(ofDraft('CONFIRM_WAIT', undefined, at), { row: { status: 'CONFIRM_WAIT' } })
  assert.deepEqual(ofDraft('CONFIRM_WAIT', 'UNKNOWN', at), { row: { status: 'CONFIRM_WAIT', asOf: at }, failed: true })
  assert.deepEqual(ofDraft('CONFIRM_WAIT', 'OUTDATED'), { row: undefined, failed: true })
  assert.deepEqual(ofDraft('REGISTERED', 'UNKNOWN', at), { row: { status: 'REGISTERED' } })
})

test('취소되거나 삭제됐거나 모르는 단계면 단계를 보이지 않음', () => {
  assert.equal(done('CANCELLED'), undefined)
  assert.equal(done('DELETED', 'RFQ'), undefined)
  assert.equal(done('REGISTERED', 'SOMETHING_NEW'), undefined)
})

test('품목 상세의 종료 사유가 있으면 삭제된 것으로 봄', () => {
  const now = new Date('2027-01-02T03:00:00Z')
  assert.deepEqual(ofLine({ stage: 'COMPARE', onHold: true }, now), { status: 'REGISTERED', stage: 'COMPARE', onHold: true, deletedAt: undefined, asOf: now.toISOString() })
  assert.equal(ofLine({}, now).stage, null)
  const closed = ofLine({ stage: 'RFQ', closedReason: 'LINE_DELETED', closedAt: '2026-12-29T01:20:00Z' }, now)
  assert.equal(closed.status, 'DELETED')
  assert.equal(closed.deletedAt, '2026-12-29T01:20:00Z')
})

test('다시 읽지 못하면 앞 결과를 남기고, 볼 수 없게 됐으면 가림', () => {
  const row = ofLine({ stage: 'RFQ' })
  assert.deepEqual(missedStage({ row }, 'ERP_UNAVAILABLE'), { row, failed: true, gone: undefined })
  assert.equal(missedStage({ row }).row, row)
  assert.equal(missedStage().row, undefined)
  for (const code of ['FORBIDDEN', 'NETWORK_NOT_ALLOWED', 'NOT_FOUND']) {
    const { row: left, gone } = missedStage({ row }, code)
    assert.equal(left, undefined)
    assert.match(gone!.text, /^진행 단계를 /)
  }
})

test('상세는 품목마다 마지막으로 끝낸 단계를 보이고, 추천 전에는 추천 실행의 상태를 보임', () => {
  assert.equal(progressOf({ stage: 'RFQ', evalRunStatus: 'DONE' }), '견적 요청 완료')
  assert.equal(progressOf({ stage: null, evalRunStatus: 'EVALUATING' }), '업체 추천 진행 중')
  for (const [evalRunStatus, text] of [['FAILED', '실패'], ['STOPPED', '중단'], ['DONE', '완료']]) assert.equal(progressOf({ stage: null, evalRunStatus }), `업체 추천 ${text}`)
  assert.equal(progressOf({ stage: null }), '업체 추천 완료 전')
  for (const stage of [undefined, '', 'NEW_STAGE']) assert.equal(progressOf({ stage }), '진행 단계를 확인할 수 없어요.')
})
