import assert from 'node:assert/strict'
import { test } from 'node:test'
import { piecesOf } from './target.ts'

const a = [{ purchaseRequestId: 'a', erpPrNo: '0010001046', itemNames: ['볼트'] }]
const b = [{ purchaseRequestId: 'b', erpPrNo: '0010001047', itemNames: [] }]

test('후보를 각 질문 바로 아래에 둠', () => {
  assert.deepEqual(piecesOf('볼트는 어느 건가요?\n\n와셔는요?\n답해 주세요.', [{ at: 11, targets: a }, { at: 18, targets: b }]), [{ text: '볼트는 어느 건가요?', targets: a }, { text: '와셔는요?', targets: b }, { text: '답해 주세요.' }])
  assert.deepEqual(piecesOf('어느 건가요?', [{ at: 7, targets: a }]), [{ text: '어느 건가요?', targets: a }])
})

test('후보가 글보다 먼저 오면 글 끝에 두고, 후보가 없으면 글을 그대로 둠', () => {
  assert.deepEqual(piecesOf('어느 건가요?', [{ at: 0, targets: a }, { at: 0, targets: b }]), [{ text: '어느 건가요?' }, { text: '', targets: a }, { text: '', targets: b }])
  assert.deepEqual(piecesOf(' 그대로\n'), [{ text: ' 그대로\n' }])
  assert.deepEqual(piecesOf(''), [{ text: '' }])
})
