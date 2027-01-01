import assert from 'node:assert/strict'
import { test } from 'node:test'
import { statusOf } from './task.ts'

const HOLD = { status: 'STOPPED', error: 'BUYER_HOLD' }
const of = <T>(...values: T[]) => async () => values.shift()!

test('보류로 멈춘 작업만 재개를 기다림', async () => {
  assert.equal(await statusOf(of(HOLD), of(true)), 'HELD')
  assert.equal(await statusOf(of({ status: 'RUNNING' }), of(true)), 'RUNNING')
  assert.equal(await statusOf(of({ status: 'STOPPED', error: 'LINE_CLOSED' }), of(true)), 'STOPPED')
})

test('확인하는 사이 재개하면 이어서 보고, 다시 보류하면 또 기다림', async () => {
  assert.equal(await statusOf(of<{ status: string; error?: string }>(HOLD, { status: 'PENDING' }), of(false)), 'PENDING')
  assert.equal(await statusOf(of(HOLD, HOLD), of(false, true)), 'HELD')
})

test('재개했는데 그대로면 다른 작업이 이어받은 것이고, 보류 여부를 모르는 화면은 받은 상태 그대로 봄', async () => {
  assert.equal(await statusOf(of(HOLD, HOLD), of(false, false)), 'TAKEN')
  assert.equal(await statusOf(of(HOLD)), 'STOPPED')
})
