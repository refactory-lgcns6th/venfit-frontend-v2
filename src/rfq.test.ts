import assert from 'node:assert/strict'
import { test } from 'node:test'
import { underway, type Rfq } from './rfq.ts'

const vendor = (vendorId: number, status: string) => ({ rfqVendorId: `rv${vendorId}`, vendorId, vendorName: `업체${vendorId}`, status, drafts: status === 'SELECTED' ? [] : [{ draftId: `d${vendorId}`, kind: 'RFQ_MAIL', status: 'APPROVAL_WAIT' }] })
const rfq = (...vendors: Rfq['vendors']): Rfq => ({ rfqId: 'r', vendors })

test('고르기만 했거나 해제한 업체는 견적요청 중으로 보지 않음', () => {
  assert.deepEqual(underway(rfq(vendor(1, 'SELECTED'), vendor(2, 'REMOVED'), vendor(3, 'REPLY_WAIT'), vendor(4, 'NEW_STATUS'))).map((v) => [v.vendorId, v.text]), [[3, '회신 대기'], [4, '진행 중']])
  assert.deepEqual(underway(null), [])
})

test('메일을 거절한 업체는 승인 대기로 보이지 않음', () => {
  const draft = (status: string) => ({ draftId: 'd', kind: 'RFQ_MAIL', status })
  const rejected = { ...vendor(1, 'DRAFT_APPROVAL_WAIT'), drafts: [draft('WRITING')] }
  const again = { ...vendor(2, 'DRAFT_APPROVAL_WAIT'), drafts: [draft('WRITING'), draft('CLOSED')] } // 닫힌 초안은 보지 않음
  assert.deepEqual(underway(rfq(rejected, again)).map((v) => v.text), ['초안 수정 필요', '초안 수정 필요'])
})
