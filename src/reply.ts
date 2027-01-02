import { amount } from './format.ts'

type Attachment = { name: string; allowed: boolean; blockedReason?: string | null }
// U-059
export type Reply = {
  mailMessageId: string
  replyType: string | null
  processStatus: string
  receivedAt: string
  isLate: boolean
  afterHandoff: boolean
  quoteIds: string[]
  attachments: Attachment[]
}
export type Candidate = { rfqId: string; rfqVendorId: string; vendorName?: string | null; clue: string; conflict?: string }
// U-060
export type ReceivedMail = { sender: string | null; subject: string | null; bodyText: string | null; attachments: Attachment[]; rfqVendorId?: string | null; candidateBindings: Candidate[] }
// U-135
export type Unlinked = { mailMessageId: string; sender: string | null; subject: string | null; receivedAt: string; processStatus: string; candidateBindings: Candidate[] }
export type Item = { erpPrNo: string | null; snapshot: { itemName?: string | null; qty?: string | null; uom?: string | null } | null } // U-051에서 쓰는 값

export const TYPES: Record<string, string> = { QUOTE: '견적', SUPPLEMENT: '보완', REVISED_QUOTE: '수정 견적', ACK: '수신 확인', QUESTION: '질문', DECLINE: '견적 거절', OTHER: '기타 회신' }

// 종류는 벤핏이 회신을 읽은 뒤에 정해짐
export const typeOf = ({ replyType }: Pick<Reply, 'replyType'>) => TYPES[replyType ?? ''] ?? '회신'

export const notesOf = (r: Pick<Reply, 'replyType' | 'processStatus' | 'isLate' | 'afterHandoff'>) => [
  r.processStatus === 'LINK_WAIT' && '이 업체가 보낸 회신인지 확인이 필요해요.', // 후보로만 올라 있음
  (['RECEIVED', 'PROCESSING'].includes(r.processStatus) || (r.processStatus === 'LINKED' && !r.replyType)) && '벤핏이 내용을 확인하고 있어요.',
  r.isLate && '회신 기한이 지난 뒤에 왔어요.',
  r.afterHandoff && 'ERP 전송 뒤에 왔어요.',
].filter((n) => n !== false)

// 같은 날 온 회신도 구분되게 시각까지 보임
export const receivedOf = (at: string) => new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export const newestFirst = (list: Reply[]) => [...list].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))

export const labelOf = ({ erpPrNo, snapshot }: Item) => [erpPrNo ?? '구매요청 번호 없음', snapshot?.itemName ?? '품목명 없음', amount(snapshot?.qty, snapshot?.uom)].filter(Boolean).join(' · ')

export type Found = { rfqVendorId: string; vendorName: string | null; item: Item }
export type Detail = { erpPrNo: string | null; lines: { itemName: string | null; requestedQty: string | null; requestedUom: string | null; closedAt?: string | null; rfqVendorStatuses?: { rfqVendorId: string; vendorName: string | null; status: string }[] }[] } // U-021에서 쓰는 값

// 회신을 연결할 수 있는 업체. 견적요청을 보냈고 끝나지 않은 품목의 업체만 남김
const NOT_SENT = ['SELECTED', 'DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'SEND_RESULT_WAIT', 'REMOVED', 'ENDED']
export const sentTo = ({ erpPrNo, lines }: Detail): Found[] => lines.filter((l) => !l.closedAt).flatMap((l) => (l.rfqVendorStatuses ?? []).filter((v) => !NOT_SENT.includes(v.status)).map(({ rfqVendorId, vendorName }) =>
  ({ rfqVendorId, vendorName, item: { erpPrNo, snapshot: { itemName: l.itemName, qty: l.requestedQty, uom: l.requestedUom } } })))

// 고른 업체는 다른 번호를 찾아도 남겨 여러 구매요청에 연결할 수 있게 함
export const mergeFound = (old: Found[], next: Found[], picked: string[]) => [...old.filter((f) => picked.includes(f.rfqVendorId) && !next.some((n) => n.rfqVendorId === f.rfqVendorId)), ...next]

// 먼저 연결된 곳. 여러 곳에 연결됐거나 담당이 아닌 업체면 알 수 없음
export const linkedAt = (rfqVendorId: string | null | undefined, known: (Pick<Candidate, 'rfqVendorId' | 'vendorName'> & { item?: Item })[]) => {
  const at = known.find((k) => k.rfqVendorId === rfqVendorId)
  return at && `이미 연결된 회신이에요. 연결된 곳: ${[at.vendorName ?? '업체명 없음', at.item && labelOf(at.item)].filter(Boolean).join(' · ')}`
}

export const unpicked = (rfqVendorIds: string[], replyType: string) => !rfqVendorIds.length ? '연결할 견적요청을 골라 주세요.' : !replyType ? '회신 종류를 골라 주세요.' : undefined
