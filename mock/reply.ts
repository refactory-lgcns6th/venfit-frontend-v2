// 업체 회신의 가짜 응답. 업체의 상태는 server.ts의 견적요청(made)을 읽음
// /chat/line-1033에서 봄: 1번 업체는 견적과 늦은 보완, 2번은 답변할 질문, 3번은 확인하지 못한 회신, 4번은 첫 조회가 실패하고 회신이 없음, 5번은 회신을 볼 수 없음
import type { IncomingMessage, ServerResponse } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'

type Attachment = { name: string; scanStatus: string; allowed: boolean; blockedReason?: string }
type Mail = { mailMessageId: string; replyType: string | null; processStatus: string; hours: number; isLate?: boolean; quoteIds?: string[]; attachments?: Attachment[]; subject: string | null; bodyText: string | null }

const pdf: Attachment = { name: '견적서.pdf', scanStatus: 'CLEAN', allowed: true }
const MAILS: Record<number, Mail[]> = {
  1: [
    { mailMessageId: 'quote', replyType: 'QUOTE', processStatus: 'LINKED', hours: 30, quoteIds: ['q-1'], attachments: [pdf, { name: '도면.zip', scanStatus: 'BLOCKED', allowed: false, blockedReason: '열 수 없는 형식의 파일이에요.' }], subject: 'RE: [견적요청] 글라스 리프트 핀 100개', bodyText: '안녕하세요.\n견적서를 첨부합니다.\n\n감사합니다.' },
    { mailMessageId: 'late', replyType: 'SUPPLEMENT', processStatus: 'LINKED', hours: 2, isLate: true, quoteIds: ['q-2', 'q-4'], subject: null, bodyText: '납기는 2주입니다.' },
  ],
  2: [{ mailMessageId: 'question', replyType: 'QUESTION', processStatus: 'LINKED', hours: 5, subject: '도면 문의', bodyText: '표면 처리 기준이 있는지 알려 주세요.' }],
  3: [
    { mailMessageId: 'waiting', replyType: null, processStatus: 'LINK_WAIT', hours: 4, subject: '견적 회신', bodyText: ' ' },
    { mailMessageId: 'scanning', replyType: null, processStatus: 'PROCESSING', hours: 1, quoteIds: ['q-7', 'q-8', 'q-9'], attachments: [{ name: '견적.pdf', scanStatus: 'PENDING', allowed: false, blockedReason: '첨부 파일을 검사하고 있어요.' }, { ...pdf, name: '검사 전.pdf' }], subject: '견적서 송부', bodyText: '첨부를 확인해 주세요.' },
  ],
}
const seen = new Set<string>()
const first = (key: string) => !seen.has(key) && !!seen.add(key)
const answered = new Set<string>()

export const needsReply = (n: number, vendorId: number) => n === 1033 && vendorId === 2 && !answered.has(`rv-${n}-${vendorId}`)

type Tools = { json: (code: number, body: unknown) => void; fail: (code: string, message: string) => void; stateOf: (n: number, vendorId: number) => string | undefined; nameOf: (id: number) => string }

// 이 파일이 답할 요청이면 true. 로그인과 역할, CSRF는 부르는 쪽에서 확인함
export async function answerReply(req: IncomingMessage, res: ServerResponse, url: URL, { json, fail, stateOf, nameOf }: Tools) {
  const path = url.pathname.replace('/api/v1', '')
  const list = path.match(/^\/rfqs\/rfq-(\d+)\/replies$/)
  const vendor = (url.searchParams.get('rfqVendorId') ?? path).match(/rv-(\d+)-(\d+)/)?.slice(1).map(Number)
  if (list || path.endsWith('/buyer-reply/complete')) {
    await wait(300)
    const [n, id] = vendor ?? []
    if (!n || !id || !stateOf(n, id) || id === 5) return fail('NOT_FOUND', '업체를 찾을 수 없습니다.'), true
    if (!list) {
      if (first('complete')) return fail('ERP_UNAVAILABLE', '가짜 오류입니다.'), true
      answered.add(`rv-${n}-${id}`)
      return json(200, { data: { rfqVendorId: `rv-${n}-${id}`, needsBuyerReply: false, completedAt: new Date().toISOString() } }), true
    }
    if (id === 4 && first('list')) return fail('ERP_UNAVAILABLE', '회신을 불러오지 못했습니다.'), true
    return json(200, { data: (n === 1033 ? MAILS[id] ?? [] : []).map(({ hours, subject: _s, bodyText: _b, ...m }) => ({ ...m, rfqVendorId: `rv-${n}-${id}`, vendorName: nameOf(id), receivedAt: new Date(Date.now() - hours * 3600_000).toISOString(), isLate: !!m.isLate, afterHandoff: false, quoteIds: m.quoteIds ?? [], attachments: m.attachments ?? [] })) }), true
  }

  const one = path.match(/^\/received-messages\/([^/]+)(?:\/attachments\/(\d+))?$/)
  if (!one || req.method !== 'GET') return false
  await wait(300)
  const mail = Object.values(MAILS).flat().find((m) => m.mailMessageId === one[1])
  if (!mail) return fail('NOT_FOUND', '회신을 찾을 수 없습니다.'), true
  if (one[2] === undefined) {
    if (mail.mailMessageId === 'late' && first('body')) return fail('ERP_UNAVAILABLE', '본문을 불러오지 못했습니다.'), true
    return json(200, { data: { mailMessageId: mail.mailMessageId, sender: 'sales@example.com', subject: mail.subject, bodyText: mail.bodyText, receivedAt: new Date().toISOString(), replyType: mail.replyType, attachments: mail.attachments ?? [], candidateBindings: [] } }), true
  }
  if (!mail.attachments?.[Number(one[2])]?.allowed || mail.mailMessageId === 'scanning') return fail('SCAN_PENDING', '첨부 파일을 검사하고 있습니다.'), true
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="quote.pdf"' })
  return res.end('%PDF-1.4\n%%EOF\n'), true
}
