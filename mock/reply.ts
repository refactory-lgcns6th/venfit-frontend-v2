// 업체 회신의 가짜 응답. 업체의 상태는 server.ts의 견적요청(made)을 읽음
// /chat/line-1033에서 봄: 1번 업체는 견적과 늦은 보완, 2번은 답변할 질문, 3번은 확인하지 못한 회신, 4번은 첫 조회가 실패하고 회신이 없음, 5번은 회신을 볼 수 없음, 6번은 견적이 둘이라 최신을 정해야 함, 7번은 기한이 지나서 온 견적을 쓸지 정해야 함, 8번은 견적에 빠진 값이 많아 다시 물어야 함
// 첫 화면에는 연결할 회신이 셋 있음: waiting은 후보 둘, nobody는 후보 없음(PR-2026-1002로 찾음), taken은 그사이 연결됨
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'
import { withRepicked } from './quotes.ts'

type Attachment = { name: string; scanStatus: string; allowed: boolean; blockedReason?: string }
type Mail = { afterHandoff?: boolean; mailMessageId: string; replyType: string | null; processStatus: string; hours: number; isLate?: boolean; quoteIds?: string[]; attachments?: Attachment[]; subject: string | null; bodyText: string | null }

const pdf: Attachment = { name: '견적서.pdf', scanStatus: 'CLEAN', allowed: true }
const MAILS: Record<number, Mail[]> = {
  1: [
    { mailMessageId: 'quote', replyType: 'QUOTE', processStatus: 'LINKED', hours: 30, quoteIds: ['q-1'], attachments: [pdf, { name: '도면.zip', scanStatus: 'BLOCKED', allowed: false, blockedReason: '열 수 없는 형식의 파일이에요.' }], subject: 'RE: [견적요청] 글라스 리프트 핀 100개', bodyText: '안녕하세요.\n견적서를 첨부합니다.\n\n감사합니다.' },
    { mailMessageId: 'late', replyType: 'SUPPLEMENT', processStatus: 'LINKED', hours: 2, isLate: true, quoteIds: ['q-2', 'q-4'], subject: null, bodyText: '납기는 2주입니다.' },
  ],
  2: [{ mailMessageId: 'question', replyType: 'QUESTION', processStatus: 'LINKED', hours: 5, subject: '도면 문의', bodyText: '표면 처리 기준이 있는지 알려 주세요.' }],
  3: [
    { mailMessageId: 'waiting', replyType: null, processStatus: 'LINK_WAIT', hours: 4, subject: '견적 회신', bodyText: ' ' },
    { mailMessageId: 'scanning', replyType: null, processStatus: 'PROCESSING', hours: 1, quoteIds: ['q-7', 'q-8', 'q-9', 'q-10', 'q-11'], attachments: [{ name: '견적.pdf', scanStatus: 'PENDING', allowed: false, blockedReason: '첨부 파일을 검사하고 있어요.' }, { ...pdf, name: '검사 전.pdf' }], subject: '견적서 송부', bodyText: '첨부를 확인해 주세요.' },
  ],
  6: [
    { mailMessageId: 'first', replyType: 'QUOTE', processStatus: 'LINKED', hours: 26, quoteIds: ['q-12'], attachments: [pdf], subject: '견적서', bodyText: '견적서를 첨부합니다.' },
    { mailMessageId: 'second', replyType: 'QUOTE', processStatus: 'LINKED', hours: 3, quoteIds: ['q-13'], attachments: [{ ...pdf, name: '수정 견적서.pdf' }, { ...pdf, name: '재질 성적서.pdf' }], subject: 'RE: 견적서', bodyText: '첨부를 확인해 주세요.' },
  ],
  7: [
    { mailMessageId: 'intime', replyType: 'QUOTE', processStatus: 'LINKED', hours: 90, quoteIds: ['q-14'], subject: '견적서', bodyText: '견적서를 보냅니다.' },
    { mailMessageId: 'late1', replyType: 'REVISED_QUOTE', processStatus: 'LINKED', hours: 20, isLate: true, quoteIds: ['q-15'], subject: '수정 견적', bodyText: '금액을 낮췄습니다.' },
    { mailMessageId: 'late2', replyType: 'REVISED_QUOTE', processStatus: 'LINKED', hours: 10, isLate: true, quoteIds: ['q-16'], subject: '수정 견적', bodyText: '금액은 추후 안내드립니다.' },
    { mailMessageId: 'after', replyType: 'REVISED_QUOTE', processStatus: 'LINKED', hours: 1, isLate: true, afterHandoff: true, quoteIds: ['q-17'], subject: '최종 견적', bodyText: '마지막으로 조정했습니다.' },
  ],
  8: [{ mailMessageId: 'lacking', replyType: 'QUOTE', processStatus: 'LINKED', hours: 6, quoteIds: ['q-18'], subject: '견적 회신', bodyText: '납기는 영업일 10일입니다. 금액은 확인하고 있습니다.' }],
}
const LOOSE: Mail[] = [
  MAILS[3][0],
  { mailMessageId: 'nobody', replyType: null, processStatus: 'LINK_WAIT', hours: 7, attachments: [pdf], subject: '견적 보내 드립니다', bodyText: '문의하신 품목의 견적입니다.' },
  { mailMessageId: 'taken', replyType: null, processStatus: 'LINK_WAIT', hours: 50, subject: null, bodyText: '확인했습니다.' },
]
const candidates: Record<string, string[]> = { waiting: ['rv-1033-3', 'rv-1002-2'], nobody: [], taken: ['rv-1002-2'] }
const links = new Map<string, { to: string[]; type: string }>()
const split = (rfqVendorId: string) => rfqVendorId.match(/rv-(\d+)-(\d+)/)?.slice(1).map(Number) ?? []
const seen = new Set<string>()
const first = (key: string) => !seen.has(key) && !!seen.add(key)
const answered = new Set<string>()

export const needsReply = (n: number, vendorId: number) => n === 1033 && vendorId === 2 && !answered.has(`rv-${n}-${vendorId}`)

type Tools = { json: (code: number, body: unknown) => void; fail: (code: string, message: string) => void; stateOf: (n: number, vendorId: number) => string | undefined; nameOf: (id: number) => string }

// 이 파일이 답할 요청이면 true. 로그인과 역할, CSRF는 부르는 쪽에서 확인함
export async function answerReply(req: IncomingMessage, res: ServerResponse, url: URL, { json, fail, stateOf, nameOf }: Tools) {
  const path = url.pathname.replace('/api/v1', '')
  const list = path.match(/^\/rfqs\/rfq-(\d+)\/replies$/)
  const vendor = split(url.searchParams.get('rfqVendorId') ?? path)
  const bindings = (id: string) => links.has(id) ? [] : (candidates[id] ?? []).map((rfqVendorId, i) => ({ rfqId: `rfq-${split(rfqVendorId)[0]}`, rfqVendorId, vendorName: nameOf(split(rfqVendorId)[1]), purchaseRequestLineId: `line-${split(rfqVendorId)[0]}`, clue: '보낸 사람 주소가 같음', ...(i && { conflict: '제목의 번호가 다름' }) }))
  const rfq = path.match(/^\/rfqs\/rfq-(\d+)$/)
  if (rfq && req.method === 'GET') {
    await wait(300)
    return json(200, { data: { rfqId: `rfq-${rfq[1]}`, erpPrNo: `PR-2026-${rfq[1]}`, snapshot: { itemName: rfq[1] === '1002' ? '세라믹 히터' : '글라스 리프트 핀', qty: '100.000', uom: 'EA' } } }), true
  }
  if (list && !url.searchParams.has('rfqVendorId')) { // 업무 기록에서 견적의 업체를 찾는 조회. 연결하지 않은 회신은 뺌
    await wait(300)
    return json(200, { data: list[1] !== '1033' ? [] : Object.entries(MAILS).flatMap(([id, all]) => all.filter((m) => !LOOSE.includes(m)).map((m) => ({ mailMessageId: m.mailMessageId, rfqVendorId: `rv-1033-${id}`, quoteIds: (m.quoteIds ?? []).flatMap(withRepicked) }))) }), true
  }
  if (list || path.endsWith('/buyer-reply/complete')) {
    await wait(300)
    const [n, id] = vendor
    if (!n || !id || !stateOf(n, id) || id === 5) return fail('NOT_FOUND', '업체를 찾을 수 없습니다.'), true
    if (!list) {
      if (first('complete')) return fail('ERP_UNAVAILABLE', '가짜 오류입니다.'), true
      answered.add(`rv-${n}-${id}`)
      return json(200, { data: { rfqVendorId: `rv-${n}-${id}`, needsBuyerReply: false, completedAt: new Date().toISOString() } }), true
    }
    const here = `rv-${n}-${id}`
    const mine = (n: number, id: number) => [
      ...(n === 1033 ? MAILS[id] ?? [] : []).filter((m) => !LOOSE.includes(m)),
      ...LOOSE.filter((m) => candidates[m.mailMessageId].includes(here) && !links.has(m.mailMessageId)),
      ...LOOSE.flatMap((m) => links.get(m.mailMessageId)?.to.includes(here) ? [{ ...m, replyType: links.get(m.mailMessageId)!.type, processStatus: 'LINKED' }] : []),
    ]
    if (id === 4 && first('list')) return fail('ERP_UNAVAILABLE', '회신을 불러오지 못했습니다.'), true
    return json(200, { data: mine(n, id).map(({ hours, subject: _s, bodyText: _b, ...m }) => ({ ...m, rfqVendorId: `rv-${n}-${id}`, vendorName: nameOf(id), receivedAt: new Date(Date.now() - hours * 3600_000).toISOString(), isLate: !!m.isLate, afterHandoff: !!m.afterHandoff, quoteIds: (m.quoteIds ?? []).flatMap(withRepicked), attachments: m.attachments ?? [] })) }), true
  }

  if (path === '/received-messages') {
    await wait(300)
    const rest = LOOSE.filter((m) => !links.has(m.mailMessageId))
    const from = Number(url.searchParams.get('cursor') ?? 0)
    return json(200, { data: rest.slice(from, from + 2).map((m) => ({ mailMessageId: m.mailMessageId, sender: 'sales@example.com', subject: m.subject, receivedAt: new Date(Date.now() - m.hours * 3600_000).toISOString(), processStatus: m.processStatus, candidateBindings: bindings(m.mailMessageId) })), meta: { nextCursor: rest.length > from + 2 ? String(from + 2) : null, partial: false } }), true
  }
  const act = path.match(/^\/received-messages\/([^/]+)\/(links|candidate-exclusions)$/)
  if (act && req.method === 'POST') {
    await wait(300)
    const body = await readJson(req) as { rfqVendorIds?: string[]; replyType?: string; rfqVendorId?: string; reason?: string }
    if (act[1] === 'taken') links.set('taken', { to: candidates.taken, type: 'ACK' })
    if (act[1] === 'taken' || links.has(act[1])) return fail('ALREADY_ATTRIBUTED', '이미 연결된 회신입니다.'), true
    if (first(act[2])) return fail('ERP_UNAVAILABLE', '가짜 오류입니다.'), true
    if (act[2] === 'links') links.set(act[1], { to: body.rfqVendorIds!, type: body.replyType! })
    else candidates[act[1]] = candidates[act[1]].filter((c) => c !== body.rfqVendorId)
    console.log(`회신 ${act[2]} ${act[1]} ${JSON.stringify(body)}`)
    return json(200, { data: { mailMessageId: act[1], rfqVendorIds: body.rfqVendorIds, rfqVendorId: body.rfqVendorId, processStatus: act[2] === 'links' ? 'LINKED' : 'LINK_WAIT' } }), true
  }

  const one = path.match(/^\/received-messages\/([^/]+)(?:\/attachments\/(\d+))?$/)
  if (!one || req.method !== 'GET') return false
  await wait(300)
  const mail = [...Object.values(MAILS).flat(), ...LOOSE].find((m) => m.mailMessageId === one[1])
  if (!mail) return fail('NOT_FOUND', '회신을 찾을 수 없습니다.'), true
  if (one[2] === undefined) {
    if (mail.mailMessageId === 'late' && first('body')) return fail('ERP_UNAVAILABLE', '본문을 불러오지 못했습니다.'), true
    return json(200, { data: { mailMessageId: mail.mailMessageId, sender: 'sales@example.com', subject: mail.subject, bodyText: mail.bodyText, receivedAt: new Date().toISOString(), replyType: mail.replyType, attachments: mail.attachments ?? [], rfqVendorId: links.get(mail.mailMessageId)?.to[0] ?? null, candidateBindings: bindings(mail.mailMessageId) } }), true
  }
  if (!mail.attachments?.[Number(one[2])]?.allowed || mail.mailMessageId === 'scanning') return fail('SCAN_PENDING', '첨부 파일을 검사하고 있습니다.'), true
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="quote.pdf"' })
  return res.end('%PDF-1.4\n%%EOF\n'), true
}
