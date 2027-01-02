// U-022의 rfq. 형식은 U-051과 같음
export type Rfq = {
  rfqId: string
  vendors: { rfqVendorId: string; vendorId: number; vendorName: string | null; status: string; drafts: { draftId: string; kind: string; status: string }[] }[]
}

export const STATUS: Record<string, string> = {
  DRAFT_APPROVAL_WAIT: '초안 승인 대기', SEND_HOLD: '발송 보류', SEND_RESULT_WAIT: '발송 결과 대기', REPLY_WAIT: '회신 대기', REPLY_CHECK_WAIT: '회신 확인 대기',
  REPLIED_NO_QUOTE: '회신 있음 · 견적 대기', QUOTE_REVIEW: '견적 검토 중', NEGOTIATING: '협상 중', QUOTED: '견적 확보', NO_REPLY: '미회신', DECLINED: '견적 거절', DEADLINE_DECISION_WAIT: '마감 처리 결정 대기', ENDED: '업무 종료',
}

// 초안을 만든 뒤의 업체. 고르기만 했거나 해제한 업체는 없음
export const underway = (rfq?: Rfq | null) => (rfq?.vendors ?? []).filter((v) => v.status !== 'SELECTED' && v.status !== 'REMOVED').map((v) => {
  const draft = v.drafts.findLast((d) => d.kind === 'RFQ_MAIL' && d.status !== 'CLOSED' && d.status !== 'SUPERSEDED') // 뺐다가 다시 고르면 닫힌 초안이 함께 옴
  return {
    vendorId: v.vendorId,
    name: v.vendorName ?? '업체명 없음',
    text: v.status === 'DRAFT_APPROVAL_WAIT' && draft?.status === 'WRITING' ? '초안 수정 필요' : STATUS[v.status] ?? '진행 중', // 메일을 거절해도 업체 상태는 그대로임
  }
})
