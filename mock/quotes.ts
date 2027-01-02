import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { json as readJson } from 'node:stream/consumers'
import { setTimeout as wait } from 'node:timers/promises'

const quote = (quoteId: string, versionNo: number, more: object): [string, Record<string, any>] => [quoteId, { quoteId, mailMessageId: 'm-6', sourceDocId: 'doc-1', sourceSelectionRequired: false, sourceCandidates: [{ rawDocId: 'doc-1', name: '수정 견적서.pdf', attachmentIndex: 0 }, { rawDocId: 'doc-2', name: '재질 성적서.pdf', attachmentIndex: 1 }], blockedAttachments: [], rfqVendorId: 'rv-5', versionNo, prevQuoteId: null, relation: 'REVISED', convertStatus: 'CONVERTED', status: 'VALID', isLatest: false, isFirstValid: false, vendorQuoteNo: 'DS-2612-07', rawItemText: '육각볼트 M8 × 30 SUS304', itemMatch: { matched: true, status: 'MATCHED', requestedItem: '육각볼트 M8', rawItemText: '육각볼트 M8 × 30 SUS304', reason: '품목명과 규격이 요청과 같음' }, quotedQty: '100.000', uom: 'EA', finalAmount: '182000.00', unitPrice: '1820.00', deliveryDate: null, leadTimeDays: 10, leadTimeBasis: 'BUSINESS_DAYS', deliveryRaw: '발주 후 영업일 10일', moq: '100.000', priceTerms: '부가세 별도', paymentTerms: '월말 마감 익월 말 현금', validUntil: '2027-01-31', fieldStatus: { finalAmount: { status: 'VERIFIED' }, leadTimeDays: { status: 'VERIFIED' } }, sourceLocations: { finalAmount: { mail: '3번째 줄', pdf: '1쪽 합계' }, leadTimeDays: '1쪽 납기', deliveryRaw: '1쪽 납기' }, missingFields: [], mismatches: [], ...more }]
const unread = { status: 'REVIEWING', convertStatus: 'PENDING', vendorQuoteNo: null, rawItemText: null, quotedQty: null, uom: null, finalAmount: null, unitPrice: null, leadTimeDays: null, leadTimeBasis: null, deliveryRaw: null, moq: null, priceTerms: null, paymentTerms: null, validUntil: null, fieldStatus: {}, sourceLocations: {}, missingFields: [] }
const quotes = new Map([
  // /chat/line-1033의 회신에 든 견적. q-1은 본문과 PDF가 다르고, q-7과 본문으로만 온 q-11은 처음 본 뒤 6초가 지나면 다 읽고, q-10은 본문으로만 온 견적을 읽지 못함
  quote('q-1', 1, { relation: 'ORIGINAL', status: 'INCOMPLETE', finalAmount: null, unitPrice: null, leadTimeDays: null, leadTimeBasis: null, deliveryRaw: null, moq: null, paymentTerms: null, validUntil: '2026-12-20', fieldStatus: { finalAmount: { status: 'MISMATCH' }, deliveryRaw: { status: 'MISMATCH' }, unitPrice: { status: 'UNVERIFIED' } }, missingFields: ['finalAmount', 'delivery'], mismatches: [{ name: 'finalAmount', mailValue: '205000.00', mailLocation: '4번째 줄', pdfValue: '208000.00', pdfLocation: '1쪽 합계' }, { name: 'deliveryRaw', mailValue: '협의', mailLocation: '5번째 줄', pdfValue: '추후 안내', pdfLocation: '1쪽 납기' }] }),
  quote('q-2', 2, { status: 'SUPERSEDED', sourceDocId: 'doc-2', finalAmount: null, fieldStatus: {}, sourceLocations: {}, missingFields: ['finalAmount'] }),
  quote('q-4', 3, { relation: 'SUPPLEMENT', isLatest: true, isFirstValid: true, fieldStatus: { finalAmount: { status: 'BUYER_CONFIRMED', evidence: '전화로 확인' } } }),
  quote('q-7', 1, { ...unread, relation: 'ORIGINAL' }),
  quote('q-11', 1, { ...unread, relation: 'ORIGINAL', convertStatus: 'CONVERTED', sourceDocId: null, sourceCandidates: [] }),
  quote('q-8', 2, { ...unread, relation: 'ORIGINAL', status: 'EXTRACT_FAILED', convertStatus: 'FAILED', conversionFailure: { code: 'UNREADABLE_PDF', message: '암호가 설정된 PDF라 읽을 수 없습니다. 암호를 푼 파일을 업체에 요청해 주세요.' } }),
  quote('q-10', 1, { ...unread, relation: 'ORIGINAL', status: 'EXTRACT_FAILED', convertStatus: 'CONVERTED', sourceDocId: null, sourceCandidates: [], itemMatch: null }),
  quote('q-9', 1, { ...unread, relation: 'ORIGINAL', sourceDocId: null, sourceSelectionRequired: true }),
  // 6번 업체는 견적을 두 번 보내 어느 것이 최신인지 정해야 함
  quote('q-12', 1, { rfqVendorId: 'rv-1033-6', relation: 'ORIGINAL', isLatest: true, isFirstValid: true, sourceCandidates: [{ rawDocId: 'doc-1', name: '견적서.pdf', attachmentIndex: 0 }] }),
  quote('q-13', 2, { rfqVendorId: 'rv-1033-6', status: 'VERSION_CONFIRM_WAIT', finalAmount: '176000.00', unitPrice: '1760.00' }),
  // 7번 업체는 기한 안에 하나, 기한이 지난 뒤에 둘, ERP 전송 뒤에 하나를 보냄
  quote('q-14', 1, { rfqVendorId: 'rv-1033-7', relation: 'ORIGINAL', isLatest: true, isFirstValid: true }),
  quote('q-15', 2, { rfqVendorId: 'rv-1033-7', late: 'PENDING', finalAmount: '171000.00' }),
  quote('q-16', 3, { rfqVendorId: 'rv-1033-7', late: 'PENDING', status: 'INCOMPLETE', finalAmount: null, missingFields: ['finalAmount'] }),
  quote('q-17', 4, { rfqVendorId: 'rv-1033-7', late: 'PENDING', finalAmount: '169000.00', validUntil: null }),
  quote('q-18', 1, { rfqVendorId: 'rv-1033-8', relation: 'ORIGINAL', status: 'INCOMPLETE', isLatest: true, sourceDocId: null, sourceCandidates: [], vendorQuoteNo: null, finalAmount: null, unitPrice: null, moq: null, paymentTerms: null, fieldStatus: { priceTerms: { status: 'UNVERIFIED' } }, sourceLocations: {}, missingFields: ['finalAmount'] }),
  quote('q-3', 3, { isLatest: true, isFirstValid: true }),
  quote('q-5', 5, { mailMessageId: 'm-8', status: 'VERSION_CONFIRM_WAIT', sourceDocId: 'doc-5', sourceCandidates: [{ rawDocId: 'doc-5', name: '재수정 견적서.pdf', attachmentIndex: 0 }], finalAmount: '176000.00', unitPrice: '1760.00' }),
  quote('q-6', 1, { mailMessageId: 'm-9', rfqVendorId: 'rv-3', relation: 'ORIGINAL', status: 'INCOMPLETE', sourceDocId: null, sourceCandidates: [], finalAmount: null, unitPrice: '1500.00', leadTimeDays: null, leadTimeBasis: null, deliveryDate: '2027-01-08', moq: null, paymentTerms: null, missingFields: ['finalAmount'] }),
])
// 협상을 시작할 때 봄. 협상을 시작하면 선정하지 않은 검토판은 쓰지 않음
export const latestOf = (n: number) => ({ comparisonId: comparisons.get(n)?.at(-1)?.quoteComparisonId as string | undefined, selected: reviews.get(n)?.at(-1)?.status === 'CONFIRMED' })
// 입고일은 주말만 빼고 셈. 비교표는 품목마다 만든 순서대로 쌓임
const comparisons = new Map<number, Record<string, any>[]>([[1013, []]])
const compare = (n: number, made: Map<number, string>, names: Map<number, string>, assumedOrderDate: string) => {
  const base = quotes.get('q-3')!
  const given: Record<number, Record<string, any> | null> = n === 1002 ? { 5: quotes.get('q-5')! } : {
    1: { ...base, finalAmount: '182000.00' }, 2: { ...base, quoteId: 'q-5', rawItemText: 'HEX BOLT M8X30 STS304', itemMatch: { matched: true, status: 'BUYER_CONFIRMED', requestedItem: '육각볼트 M8', rawItemText: 'HEX BOLT M8X30 STS304', extractorMatched: false }, finalAmount: '176000.00', unitPrice: '1760.00', leadTimeDays: 20, leadTimeBasis: 'CALENDAR_DAYS', validUntil: '2026-12-20' },
    3: { ...base, quoteId: 'q-6', status: 'INCOMPLETE', finalAmount: null, unitPrice: '1500.00', leadTimeDays: null, deliveryDate: '2027-01-08', moq: '1000.000' },
  }
  const requestedDeliveryDate = '2027-01-15'
  const rows = [...made].map(([vendorId, state]) => {
    const q = given[vendorId]
    const row = { quoteComparisonRowId: randomUUID(), rfqVendorId: `rv-${n}-${vendorId}`, vendorName: names.get(vendorId) }
    if (!q) return { ...row, inclusion: state === 'REPLIED_NO_QUOTE' ? 'HOLD' : 'NO_REPLY', inclusionReason: state === 'REPLIED_NO_QUOTE' ? '견적 없는 회신' : null, leadTimeKind: 'UNKNOWN' }
    const kind = q.deliveryDate ? 'FIXED_DATE' : q.leadTimeDays != null ? q.leadTimeBasis : 'UNKNOWN'
    const at = new Date(`${assumedOrderDate}T00:00:00Z`)
    for (let left = q.leadTimeDays ?? 0; left > 0;) {
      at.setUTCDate(at.getUTCDate() + 1)
      if (kind !== 'BUSINESS_DAYS' || at.getUTCDay() % 6) left--
    }
    const expectedArrivalDate: string | null = q.deliveryDate ?? (kind === 'UNKNOWN' ? null : at.toISOString().slice(0, 10))
    const [inclusion, inclusionReason] = q.status === 'VERSION_CONFIRM_WAIT' ? ['HOLD', '최신 견적판 확인 대기'] : kind === 'UNKNOWN' && q.deliveryRaw ? ['HOLD', '납기 기준(달력일·영업일) 불명'] : q.status === 'VALID' ? ['INCLUDED', null] : ['REFERENCE_ONLY', q.finalAmount ? '납기 미확인' : '최종 금액 미확인']
    const { quoteId, rawItemText, itemMatch, finalAmount, unitPrice, moq, priceTerms, paymentTerms, validUntil } = q
    return { ...row, quoteId, rawItemText, itemMatch, finalAmount, unitPrice, moq, priceTerms, paymentTerms, validUntil, inclusion, inclusionReason, leadTimeKind: q.deliveryDate ? 'FIXED_DATE' : q.leadTimeDays != null ? 'LEAD_DAYS' : 'UNKNOWN', expectedArrivalDate, arrivalBasis: { kind, assumedOrderDate, leadTimeDays: q.leadTimeDays ?? undefined, deliveryRaw: kind === 'UNKNOWN' ? q.deliveryRaw : undefined }, meetsRequestedDate: expectedArrivalDate && expectedArrivalDate <= requestedDeliveryDate }
  })
  const all = comparisons.get(n) ?? []
  comparisons.set(n, all)
  const same = all.at(-1)
  const plain = (r: object[]) => JSON.stringify(r.map((x) => ({ ...x, quoteComparisonRowId: '' })))
  if (same?.assumedOrderDate === assumedOrderDate && plain(same.rows) === plain(rows)) return same
  all.push({ quoteComparisonId: `cmp-${n}-${all.length + 1}`, versionNo: all.length + 1, item: { erpItemCode: 'VDF-801', itemName: '육각볼트 M8', specs: { category: ['체결 부품'], specList: [{ specName: '길이', unit: 'mm', value: 30 }] } }, basisQty: '100.000', basisUom: 'EA', requestedDeliveryDate, assumedOrderDate, calendarKey: 'KR_DEFAULT:v1', status: 'READY', rows, createdAt: new Date().toISOString() })
  return all.at(-1)!
}

const reviews = new Map<number, Record<string, any>[]>()
const rankOf = (n: number, basis: Record<string, any>, why: string) => {
  const able = basis.rows.filter((r: any) => r.inclusion === 'INCLUDED').sort((a: any, b: any) => Number(b.meetsRequestedDate) - Number(a.meetsRequestedDate) || a.finalAmount - b.finalAmount || a.expectedArrivalDate.localeCompare(b.expectedArrivalDate))
  const rows: Record<string, any>[] = [...able, ...basis.rows.filter((r: any) => r.inclusion !== 'INCLUDED')].map((r: any, i) => ({ ...r, quoteComparisonRowId: randomUUID(), meetsRequired: i < able.length, rank: i < able.length ? i + 1 : null, reason: i ? null : '희망 입고일 안에 받을 수 있고 요청한 규격과 수량이 모두 맞음', reasonEvidenceIds: [] }))
  const made = reviews.get(n) ?? []
  reviews.set(n, made)
  made.push({ basis: basis.quoteComparisonId, quoteComparisonId: `rev-${n}-${made.length + 1}`, versionNo: made.length + 1, status: 'READY', rankingBasis: 'BASE', rankingBasisReason: '최근 유효 선정 이력이 3건(10건 미만)으로 기본 순위를 적용했습니다.', isFallbackModel: false, fallbackAckAt: null, earlyDecision: why ? { reason: why } : null, basisQty: basis.basisQty, basisUom: basis.basisUom, selection: null, rows, createdAt: new Date().toISOString() })
  return made.at(-1)!
}

const transfers = new Map<string, Record<string, any>>() // 요청 키별로 받은 선정
const sentToErp = new Map<number, Record<string, any>>([[2, { // ERP 전송 결과 알림이 가리킴
  draftId: 'erp-2', status: 'PARTIAL', approvedBy: 'E2001', approvedAt: '2027-01-01T01:00:00Z', firstExecutedAt: '2027-01-01T01:00:00Z', completedAt: null,
  receipts: [['한빛정밀', 'RECEIVED', '801798530', true], ['대성기공', 'UNKNOWN', null, null]].map(([vendorName, status, receiptNo, matched], i) => ({ handoffReceiptId: `hr-2-${i}`, rfqVendorId: `rv-2-${i + 1}`, vendorName, quoteId: `q-2-${i + 1}`, lastCheckedAt: '2027-01-01T01:00:00Z', status, receiptNo, revision: receiptNo && 1, rejectReason: null, matched })),
  excluded: [{ rfqVendorId: 'rv-2-3', vendorName: '새론테크', reason: 'NO_VALID_QUOTE' }],
}]]) // ERP로 보낸 전송. 품목 번호 뒤에 9를 붙인 것은 추가 전송
const afterQuotes = new Map<number, Record<string, any>>() // 전송이 끝난 뒤에 온 견적
export const sentOf = (n: number) => [sentToErp.get(n), sentToErp.get(n * 10 + 9)].filter((t) => !!t).map(({ draftId, status, approvedAt, receipts }) => ({ draftId, status, approvedAt, receipts }))
const hashOf = (t: Record<string, any>) => `hash-${t.draftId}-${t.versionNo ?? 1}`
// 마지막 업체만 reason에 따라 거절되거나 접수 여부를 모르게 됨
const sendToErp = (n: number, review: Record<string, any>, at: string, reason: string) => {
  const [status, last] = reason.includes('거절') ? ['CORRECTION_WAIT', { status: 'REJECTED', rejectReason: 'RFQ_NOT_PUBLISHED' }] : reason.includes('모름') ? ['PARTIAL', { status: 'UNKNOWN' }] : ['DONE']
  const sent = review.rows.filter((r: any) => r.inclusion === 'INCLUDED')
  const unlisted = reason.includes('등록') ? sent.splice(0, 1) : []
  if (reason.includes('회신')) afterQuotes.set(n, { quoteId: `after-${n}`, versionNo: 2, rfqVendorId: sent[0].rfqVendorId, vendorName: sent[0].vendorName, receivedAt: new Date().toISOString(), prevQuoteId: sent[0].quoteId, priorHandoffReceiptId: `hr-${n}-0`, changes: [{ name: 'finalAmount', previousValue: '182000.00', value: '171000.00' }, { name: 'leadTimeDays', previousValue: 14, value: 10 }], rehandoffDecision: null })
  sentToErp.set(n, {
    draftId: `erp-${n}`, status, approvedBy: 'E2001', approvedAt: at, firstExecutedAt: at, completedAt: status === 'DONE' ? at : null,
    receipts: sent.map((r: any, i: number) => ({ handoffReceiptId: `hr-${n}-${i}`, rfqVendorId: r.rfqVendorId, vendorName: r.vendorName, quoteId: r.quoteId, lastCheckedAt: at, status: 'RECEIVED', receiptNo: `80179853${i}`, revision: 1, rejectReason: null, matched: true, ...(last && i === sent.length - 1 && { receiptNo: null, revision: null, matched: null, ...last }) })),
    excluded: [...unlisted.map((r: any) => ({ rfqVendorId: r.rfqVendorId, vendorName: r.vendorName, reason: 'ERP_UNREGISTERED' })), ...review.rows.filter((r: any) => r.inclusion !== 'INCLUDED').map((r: any) => ({ rfqVendorId: r.rfqVendorId, vendorName: r.vendorName, reason: 'NO_VALID_QUOTE' }))],
  })
  return status
}
const draftMore = (n: number, { rfqVendorId, vendorName, quoteId }: Record<string, any>) => {
  const t = { draftId: `erp-${n}9`, versionNo: 1, status: 'APPROVAL_WAIT', approvedAt: null, completedAt: null, receipts: [], excluded: [], fresh: [{ handoffReceiptId: `hr-${n}-9`, rfqVendorId, vendorName, quoteId }], targets: [{ rfqVendorId, vendorId: 0, vendorName, erpVendorCode: 'V0', quoteId, finalAmount: '171000.00', deliveryDate: '2027-01-08', leadTimeDays: null, validUntil: '2027-02-28' }] }
  sentToErp.set(n * 10 + 9, t)
  return t
}

const repicked = new Map<string, string>() // 다른 PDF를 골라 새로 만든 견적
export const withRepicked = (id: string): string[] => [id, ...(repicked.has(id) ? withRepicked(repicked.get(id)!) : [])]

type Reply = { json: (status: number, body: unknown) => unknown; fail: (code: string, message: string) => unknown }

// 받은 견적과 비교표. 로그인과 역할은 부르는 쪽에서 확인함. 다룬 주소면 true
export async function answerQuotes(req: IncomingMessage, res: ServerResponse, url: URL, { json, fail }: Reply, line: (n: number) => { made: Map<number, string>; names: Map<number, string>; closed: boolean }) {
  // U-070, U-071
  const [, quoteId, source] = url.pathname.match(/^\/api\/v1\/quotes\/([^/]+?)(\/source)?$/) ?? []
  if (quoteId && req.method === 'GET') {
    await wait(300)
    const q = quotes.get(quoteId)
    if (['q-7', 'q-11'].includes(quoteId!) && q?.status === 'REVIEWING') setTimeout(({ sourceDocId, sourceCandidates }) => Object.assign(q, quotes.get('q-3'), { quoteId, versionNo: 1, relation: 'ORIGINAL', sourceDocId, sourceCandidates }), 6000, q)
    if (!q || (source && !q.sourceDocId)) fail('NOT_FOUND', '대상을 찾을 수 없습니다.')
    else if (source) res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('견적서.pdf')}` }).end('%PDF-1.4\n%%EOF\n')
    else json(200, { data: q })
    return true
  }

  // U-127. 값과 근거만 확인하고 형식은 숫자인지만 봄. 근거에 '유실'을 쓰면 저장한 뒤 응답이 끊김
  const fixing = url.pathname.match(/^\/api\/v1\/quotes\/([^/]+)\/fields$/)?.[1]
  if (fixing && req.method === 'PATCH') {
    const { fields } = await readJson(req) as { fields: { name: string; status: string; value?: string | true; evidence?: string }[] }
    await wait(400)
    const q = quotes.get(fixing)
    if (!q) return fail('NOT_FOUND', '견적을 찾을 수 없습니다.'), true
    if (['SUPERSEDED', 'REVIEWING'].includes(q.status) || (q.status === 'EXTRACT_FAILED' && q.sourceDocId)) return fail('VALIDATION_FAILED', '값을 보완하거나 불일치로 표시할 수 없는 견적 상태입니다.'), true
    const digits = { finalAmount: 2, unitPrice: 2, quotedQty: 3, moq: 3, leadTimeDays: 0 } as Record<string, number>
    const values = new Map<string, unknown>()
    for (const f of fields) {
      if (!f.evidence || (f.status === 'BUYER_CONFIRMED' && !f.value)) return fail('EVIDENCE_REQUIRED', '확정 값과 근거가 모두 필요합니다.'), true
      const number = Number(String(f.value).replaceAll(',', ''))
      if (f.status === 'BUYER_CONFIRMED' && f.name in digits && !(number > 0)) return fail('VALIDATION_FAILED', f.name === 'finalAmount' ? '원화 최종 금액 형식이 올바르지 않습니다.' : '수량 형식이 올바르지 않습니다.'), true
      values.set(f.name, f.status === 'MISMATCH' ? null : f.name === 'leadTimeDays' ? number : f.name in digits ? number.toFixed(digits[f.name]) : f.value)
    }
    for (const { name, status, evidence } of fields) {
      q.fieldStatus = { ...q.fieldStatus, [name]: { status, evidence } }
      q.mismatches = [...q.mismatches.filter((m: { name: string }) => m.name !== name), ...(status === 'MISMATCH' ? [{ name, mailValue: null, mailLocation: null, pdfValue: null, pdfLocation: null }] : [])]
      if (name === 'itemMatch') q.itemMatch = { ...q.itemMatch, matched: status !== 'MISMATCH', status: status === 'MISMATCH' ? 'UNMATCHED' : status }
      else q[name] = values.get(name)
      if (status === 'BUYER_CONFIRMED' && name === 'deliveryDate') Object.assign(q, { leadTimeDays: null, leadTimeBasis: null, fieldStatus: { ...q.fieldStatus, leadTimeDays: { status: 'UNVERIFIED' }, leadTimeBasis: { status: 'UNVERIFIED' } } })
      if (status === 'BUYER_CONFIRMED' && ['leadTimeDays', 'leadTimeBasis'].includes(name) && q.leadTimeDays && q.deliveryDate) Object.assign(q, { deliveryDate: null, fieldStatus: { ...q.fieldStatus, deliveryDate: { status: 'UNVERIFIED' } } })
    }
    q.missingFields = [!q.itemMatch?.matched && 'itemMatch', !q.quotedQty && 'quotedQty', !q.uom && 'uom', !q.finalAmount && 'finalAmount', !q.deliveryDate && !q.leadTimeDays && 'delivery', !q.deliveryDate && q.leadTimeDays && !q.leadTimeBasis && 'leadTimeBasis'].filter(Boolean)
    q.status = q.missingFields.length || Number(q.quotedQty) !== 100 || q.uom !== 'EA' ? 'INCOMPLETE' : 'VALID'
    if (fields.some((f) => f.evidence!.includes('유실'))) return res.destroy(), true
    json(200, { data: { quoteId: fixing, fieldStatus: q.fieldStatus, missingFields: q.missingFields, status: q.status } })
    return true
  }

  // U-128. 사유에 '유실'을 쓰면 정한 뒤 응답이 끊김
  const settling = url.pathname.match(/^\/api\/v1\/rfq-vendors\/([^/]+)\/latest-quote$/)?.[1]
  if (settling && req.method === 'PUT') {
    const { quoteId, reason } = await readJson(req) as { quoteId: string; reason?: string }
    await wait(400)
    const q = quotes.get(quoteId)
    const mine = [...quotes.values()].filter((x) => x.rfqVendorId === settling)
    if (!q || !mine.includes(q)) return fail('NOT_FOUND', '견적을 찾을 수 없습니다.'), true
    if (mine.some((x) => x.status === 'VERSION_CONFIRM_WAIT')) {
      if (!['VERSION_CONFIRM_WAIT', 'VALID', 'INCOMPLETE'].includes(q.status)) return fail('VALIDATION_FAILED', '최신 견적으로 선택할 수 없는 상태입니다.'), true
      for (const x of mine) if (x !== q && x.status !== 'REVIEWING') Object.assign(x, { status: 'SUPERSEDED', isLatest: false })
      Object.assign(q, { status: q.missingFields?.length ? 'INCOMPLETE' : 'VALID', isLatest: true, settled: true })
    } else if (!q.isLatest || !q.settled) return fail('VALIDATION_FAILED', '최신 견적 확정이 필요한 업체가 아닙니다.'), true
    if (reason?.includes('유실')) return res.destroy(), true
    return json(200, { data: { rfqVendorId: settling, latestQuoteId: quoteId, status: q.status } }), true
  }

  // U-064. 넣기로 한 유효한 견적이 더 최근이면 최신이 됨. 사유에 '유실'을 쓰면 정한 뒤 응답이 끊김
  const late = url.pathname.match(/^\/api\/v1\/quotes\/([^/]+)\/late-decision$/)?.[1]
  if (late && req.method === 'POST') {
    const { decision, reason } = await readJson(req) as { decision: string; reason?: string }
    await wait(400)
    const q = quotes.get(late)
    if (!q) return fail('NOT_FOUND', '견적을 찾을 수 없습니다.'), true
    if (!req.headers['idempotency-key']) return fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.'), true
    if (!reason?.trim()) return fail('REASON_REQUIRED', '사유를 입력해 주세요.'), true
    if (!q.late) return fail('NOT_LATE', '회신 기한 안에 도착한 견적입니다.'), true
    if (q.late !== decision) {
      Object.assign(q, { late: decision, isLatest: false })
      // 쓸 수 있는 견적 중 가장 최근 것만 최신이고 나머지는 이전 견적임
      const use = [...quotes.values()].filter((x) => x.rfqVendorId === q.rfqVendorId && (!x.late || x.late === 'ACCEPTED') && ['VALID', 'SUPERSEDED'].includes(x.status)).sort((a, b) => b.versionNo - a.versionNo)
      use.forEach((x, i) => Object.assign(x, i ? { status: 'SUPERSEDED', isLatest: false } : { status: 'VALID', isLatest: true }))
    }
    if (reason.includes('유실')) return res.destroy(), true
    return json(200, { data: { quoteId: late, lateDecision: decision, lateDecidedBy: 'E2001' } }), true
  }

  // U-146. 재질 성적서는 읽지 못하고, 나머지는 4초 뒤에 읽힘
  const picking = url.pathname.match(/^\/api\/v1\/quotes\/([^/]+)\/source-selection$/)?.[1]
  if (picking && req.method === 'PUT') {
    const { rawDocId } = await readJson(req) as { rawDocId: string }
    await wait(400)
    const old = quotes.get(picking)
    if (!old) return fail('NOT_FOUND', '견적을 찾을 수 없습니다.'), true
    const file = (old.sourceCandidates as { rawDocId: string; name: string }[]).find((c) => c.rawDocId === rawDocId)
    const before = repicked.get(picking)
    if (before && quotes.get(before)!.sourceDocId === rawDocId) return json(200, { data: { quoteId: before, rawDocId, status: quotes.get(before)!.status } }), true
    if (!file || old.status === 'SUPERSEDED') return fail('VALIDATION_FAILED', '이 회신에 붙은 허용된 PDF만 고를 수 있습니다.'), true
    const isNew = ['VALID', 'INCOMPLETE', 'VERSION_CONFIRM_WAIT'].includes(old.status)
    const quoteId = isNew ? `q-${quotes.size + 1}` : picking
    const next: Record<string, any> = { ...old, ...unread, quoteId, versionNo: isNew ? Math.max(...[...quotes.values()].filter((x) => x.rfqVendorId === old.rfqVendorId).map((x) => x.versionNo)) + 1 : old.versionNo, conversionFailure: null, mismatches: [], sourceDocId: rawDocId, sourceSelectionRequired: false, isLatest: false, isFirstValid: false }
    if (isNew) {
      Object.assign(old, { status: 'SUPERSEDED', isLatest: false })
      repicked.set(picking, quoteId)
    }
    quotes.set(quoteId, next)
    setTimeout(() => {
      Object.assign(next, file.name === '재질 성적서.pdf' ? { status: 'EXTRACT_FAILED', convertStatus: 'FAILED', conversionFailure: { code: 'UNREADABLE_PDF', message: '암호가 설정된 PDF라 읽을 수 없습니다. 암호를 푼 파일을 업체에 요청해 주세요.' } } : { ...quotes.get('q-3')!, quoteId, rfqVendorId: old.rfqVendorId, versionNo: next.versionNo, relation: old.relation, sourceDocId: rawDocId, sourceCandidates: old.sourceCandidates })
    }, 4000)
    return json(200, { data: { quoteId, rawDocId, status: 'REVIEWING' } }), true
  }

  // U-090, U-091, U-092. 견적이 없는 업체가 있으면 회신 기한 전으로 봄. 사유에 '협상'을 쓰면 협상 중으로 봄. PR-2026-1013은 업체를 선정한 뒤 끝남
  const reviewing = url.pathname.match(/^\/api\/v1\/(?:purchase-request-lines\/line-(\d+)\/final-reviews|final-reviews\/rev-(\d+)-(\d+))$/)
  if (reviewing) {
    const n = Number(reviewing[1] ?? reviewing[2])
    const { made, names, closed } = line(n)
    if (n === 1013 && !reviews.has(n)) {
      const review = rankOf(n, compare(n, made, names, '2026-12-24'), '')
      review.status = 'CONFIRMED'
      review.selection = { rfqVendorId: 'rv-1013-1', quoteId: 'q-3', reason: '납기와 품질을 함께 봄', selectedBy: 'E2001', selectedAt: '2026-12-26T06:00:00Z' }
      sendToErp(n, review, '2026-12-26T06:00:00Z', '')
    }
    await wait(500)
    const all = reviews.get(n) ?? []
    const last = all.at(-1)
    if (req.method === 'POST') {
      const { basisQuoteComparisonId, earlyDecision } = await readJson(req) as { basisQuoteComparisonId: string; earlyDecision?: { reason?: string } }
      const basis = comparisons.get(n)?.at(-1)
      const why = earlyDecision?.reason?.trim() ?? ''
      if (req.headers['x-xsrf-token'] !== 'mock-csrf') fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
      else if (!req.headers['idempotency-key']) fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
      else if (closed) fail('LINE_CLOSED', '끝난 업무입니다.')
      else if (basis?.quoteComparisonId !== basisQuoteComparisonId) fail('REVIEW_VERSION_STALE', '최신 비교표가 아닙니다. 비교표를 다시 확인해 주세요.')
      else if (why.includes('협상') || [...made.values()].includes('NEGOTIATING')) fail('NEGOTIATION_NOT_CLOSED', '협상이 진행 중인 업체가 있어 최종 검토판을 만들 수 없습니다.')
      else if (!why && basis!.rows.some((r: any) => !r.quoteId)) fail('REASON_REQUIRED', '회신 기한 전 견적을 받지 못한 업체가 있어 조기 진행 사유가 필요합니다.')
      else json(200, { data: last?.basis === basisQuoteComparisonId && (last.earlyDecision?.reason ?? '') === why ? last : rankOf(n, basis!, why) })
      return true
    }
    const found = all[Number(reviewing[3]) - 1]
    if (reviewing[1]) json(200, { data: all.slice(-1).map(({ quoteComparisonId, versionNo, rankingBasis, status, createdAt }) => ({ quoteComparisonId, versionNo, rankingBasis, status, createdAt })), meta: { nextCursor: null } })
    else if (found) json(200, { data: found })
    else fail('NOT_FOUND', '최종 검토판을 찾을 수 없습니다.')
    return true
  }

  // U-095, U-096, U-142. 보낼 견적 목록은 검토판을 만들고 3초 뒤에 준비됨. 선정 이유에 '보류', '승인 전', '모름', '거절'을 쓰면 그 결과를 돌려줌
  const selecting = url.pathname.match(/^\/api\/v1\/purchase-request-lines\/line-(\d+)\/erp-transfer(-target)?s$/)
  const checking = url.pathname.match(/^\/api\/v1\/comparisons\/rev-(\d+)-(\d+)\/fallback-review\/acknowledge$/)
  if (selecting || checking) {
    if (req.method === 'POST' && req.headers['x-xsrf-token'] !== 'mock-csrf') {
      fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
      return true
    }
    await wait(500)
    if (checking) {
      const review = reviews.get(Number(checking[1]))?.[Number(checking[2]) - 1]
      if (!review) fail('NOT_FOUND', '비교 결과를 찾을 수 없습니다.')
      else {
        review.fallbackAckAt ??= new Date().toISOString()
        json(200, { data: { quoteComparisonId: review.quoteComparisonId, fallbackAckBy: 'E2001', fallbackAckAt: review.fallbackAckAt } })
      }
      return true
    }
    const n = Number(selecting![1])
    const review = reviews.get(n)?.at(-1)
    const sent = sentToErp.get(n * 10 + 9) ?? sentToErp.get(n)
    if (selecting![2] && sent) { // 선정한 뒤에는 다시 보낼 목록을 줌
      json(200, { data: { draftId: sent.draftId, versionNo: sent.versionNo ?? 1, payloadHash: hashOf(sent), erpCondition: { ready: true, reason: null, erpStatus: 'approved' }, targets: sent.targets ?? [], excluded: sent.excluded } })
      return true
    }
    if (selecting![2]) {
      if (!review || Date.now() - Date.parse(review.createdAt) < 3000) fail('NOT_FOUND', '전송 묶음 초안을 찾을 수 없습니다.')
      else json(200, { data: {
        draftId: `erp-${n}`, versionNo: 1, payloadHash: `hash-${review.quoteComparisonId}`, erpCondition: { ready: true, reason: null, erpStatus: 'approved' },
        targets: review.rows.filter((r: any) => r.inclusion === 'INCLUDED').map((r: any, i: number) => ({ rfqVendorId: r.rfqVendorId, vendorId: i, vendorName: r.vendorName, erpVendorCode: `V${i}`, quoteId: r.quoteId, finalAmount: r.finalAmount, deliveryDate: r.expectedArrivalDate, leadTimeDays: null, validUntil: r.validUntil })),
        excluded: review.rows.filter((r: any) => r.inclusion !== 'INCLUDED').map((r: any) => ({ rfqVendorId: r.rfqVendorId, vendorName: r.vendorName, quoteId: null, reason: 'NO_VALID_QUOTE' })),
      } })
      return true
    }
    const key = String(req.headers['idempotency-key'] ?? '')
    const { quoteComparisonId, rfqVendorId, selectionReason, approvedPayloadHash } = await readJson(req) as Record<string, string>
    const row = review?.rows.find((r: any) => r.rfqVendorId === rfqVendorId)
    if (!key) fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
    else if (transfers.has(key)) json(202, { data: transfers.get(key) })
    else if (line(n).closed) fail('LINE_CLOSED', '끝난 업무입니다.')
    else if (review?.selection) fail('ALREADY_SELECTED', '이미 업체 선정이 완료된 품목행입니다.')
    else if (!selectionReason?.trim()) fail('REASON_REQUIRED', '업체 선정 사유가 필요합니다.')
    else if (review?.quoteComparisonId !== quoteComparisonId || comparisons.get(n)?.at(-1)?.quoteComparisonId !== review.basis) fail('REVIEW_VERSION_STALE', '최신 최종 검토판이 아닙니다.')
    else if (approvedPayloadHash !== `hash-${quoteComparisonId}`) fail('VERSION_MISMATCH', '전송 묶음 버전 또는 해시가 일치하지 않습니다.')
    else if (selectionReason.includes('보류')) fail('BUYER_HOLD', '보류 중인 구매요청입니다.')
    else if (selectionReason.includes('승인 전')) fail('ERP_NOT_READY', 'ERP 승인 조건이 충족되지 않았습니다.')
    else if (!row?.rank) fail('VENDOR_NOT_ELIGIBLE', '선정 가능한 유효 견적 업체가 아닙니다.')
    else {
      const selectedAt = new Date().toISOString()
      review.status = 'CONFIRMED'
      review.selection = { rfqVendorId, quoteId: row.quoteId, reason: selectionReason, selectedBy: 'E2001', selectedAt }
      transfers.set(key, { draftId: `erp-${n}`, selectedAt, status: sendToErp(n, review, selectedAt, selectionReason) })
      json(202, { data: transfers.get(key) })
    }
    return true
  }

  // U-097, U-098, U-129, U-131, U-147. 이유에 '모름'을 쓴 선정은 두 번째로 다시 확인할 때 접수된 것으로 나옴
  const sending = url.pathname.match(/^\/api\/v1\/erp-transfers\/erp-(\d+)(?:\/reconcile|(\/approve)|\/receipts\/([^/]+)\/resolve)?$/)
  if (sending) {
    await wait(400)
    const n = Number(sending[1])
    const t = sentToErp.get(n)
    const r = t?.receipts.find((x: any) => x.handoffReceiptId === sending[3])
    const now = new Date().toISOString()
    const change = (pick: (x: any) => boolean, more: object, rest: object = {}) => {
      const receipts = [...t!.receipts, ...(t!.fresh ?? [])].map((x: any) => pick(x) ? { ...x, lastCheckedAt: now, ...more } : x)
      const done = receipts.every((x: any) => x.matched)
      sentToErp.set(n, { ...t, receipts, fresh: undefined, ...rest, ...(done && { status: 'DONE', completedAt: now }) })
    }
    if (!t || (sending[3] && !r)) fail('NOT_FOUND', '전송 묶음을 찾을 수 없습니다.')
    else if (req.method === 'GET') json(200, { data: t })
    else if (req.headers['x-xsrf-token'] !== 'mock-csrf') fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    else if (req.method === 'PATCH') {
      const { excluded: out } = await readJson(req) as unknown as { excluded: { rfqVendorId: string; reason: string }[] }
      if (t.receipts.some((x: any) => x.status === 'UNKNOWN')) fail('TRANSFER_IN_PROGRESS', '결과를 확인하지 못한 접수가 있습니다.')
      else if (req.headers['if-match'] !== hashOf(t)) fail('VERSION_MISMATCH', 'If-Match 해시가 현재 판과 일치하지 않습니다.')
      else if (out.some((e) => !e.reason?.trim())) fail('REASON_REQUIRED', '제외 사유가 필요합니다.')
      else {
        const left = [...t.receipts, ...(t.fresh ?? [])].filter((x: any) => !x.matched)
        const reasonOf = new Map(out.map((e) => [e.rfqVendorId, e.reason]))
        const targets = left.filter((x: any) => !reasonOf.has(x.rfqVendorId)).map((x: any, i: number) => ({ rfqVendorId: x.rfqVendorId, vendorId: i, vendorName: x.vendorName, erpVendorCode: `V${i}`, quoteId: x.quoteId, finalAmount: '171000.00', deliveryDate: '2027-01-08', leadTimeDays: null, validUntil: '2027-02-28' }))
        const excluded = [...t.excluded.filter((e: any) => e.reason === 'NO_VALID_QUOTE'), ...left.filter((x: any) => reasonOf.has(x.rfqVendorId)).map((x: any) => ({ rfqVendorId: x.rfqVendorId, vendorName: x.vendorName, reason: reasonOf.get(x.rfqVendorId) }))]
        const next = { ...t, versionNo: (t.versionNo ?? 1) + 1, targets, excluded, ...(targets.length ? { status: 'APPROVAL_WAIT', approvedAt: null } : { status: 'DONE', completedAt: now }) }
        sentToErp.set(n, next)
        json(200, { data: { draftId: t.draftId, versionNo: next.versionNo, payloadHash: hashOf(next), targets, excluded } })
      }
    } else if (!req.headers['idempotency-key']) fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
    else if (sending[2]) {
      const key = String(req.headers['idempotency-key'])
      const { approvedPayloadHash } = await readJson(req) as Record<string, string>
      if (transfers.has(key)) json(202, { data: transfers.get(key) })
      else if (t.status !== 'APPROVAL_WAIT') fail('ALREADY_COMPLETED', '이미 완료된 전송 묶음입니다.')
      else if (approvedPayloadHash !== hashOf(t)) fail('VERSION_MISMATCH', '전송 묶음 버전 또는 해시가 일치하지 않습니다.')
      else {
        change((x) => t.targets.some((y: any) => y.rfqVendorId === x.rfqVendorId), { status: 'RECEIVED', receiptNo: '801798700', revision: 1, rejectReason: null, matched: true }, { status: 'CORRECTION_WAIT', approvedAt: now })
        transfers.set(key, { draftId: t.draftId, selectedAt: now, status: sentToErp.get(n)!.status })
        json(202, { data: transfers.get(key) })
      }
    } else if (!sending[3]) {
      const checks = (t.checks ?? 0) + 1
      change((x) => x.status === 'UNKNOWN', checks > 1 ? { status: 'RECEIVED', receiptNo: '801798599', revision: 1, matched: true } : {}, { checks })
      const { status, receipts } = sentToErp.get(n)!
      json(200, { data: { status, receipts } })
    } else {
      const { resolution, receiptNo, contentConfirmed, evidenceNote } = await readJson(req) as Record<string, any>
      const received = resolution === 'CONFIRMED_RECEIVED'
      if (r.status !== 'UNKNOWN') fail('ALREADY_COMPLETED', '이미 확정된 접수 건입니다.')
      else if (!evidenceNote || evidenceNote.trim().length < 10) fail('EVIDENCE_REQUIRED', '수동 해소 근거는 10자 이상 입력해야 합니다.')
      else if (received ? !receiptNo || !contentConfirmed : receiptNo != null || contentConfirmed != null) fail('VALIDATION_FAILED', '입력값을 확인해 주세요.')
      else {
        change((x) => x === r, received ? { status: 'RECEIVED', receiptNo, matched: true } : { status: 'FAILED', rejectReason: 'MANUAL_CONFIRMED_NOT_RECEIVED' }, { status: 'CORRECTION_WAIT' })
        json(200, { data: { draftId: t.draftId, handoffReceiptId: r.handoffReceiptId, receiptStatus: received ? 'RECEIVED' : 'FAILED', receiptNo, erpRevision: null, matched: received || null, draftStatus: sentToErp.get(n)!.status, erpLookupStatus: 'NOT_FOUND', resolvedBy: 'E2001', resolvedAt: now } })
      }
    }
    return true
  }

  // U-065, U-066, U-130. 선정 이유에 '회신'을 쓰면 첫 업체가 전송 뒤에 새 견적을 보내고, '등록'을 쓰면 첫 업체가 거래처가 아니라서 빠짐. 추가 전송의 첫 요청은 아직 등록 전으로 답함
  const after = url.pathname.match(/^\/api\/v1\/(?:purchase-request-lines\/line-(\d+)\/(post-handoff-quotes|erp-transfer-drafts)|quotes\/after-(\d+)\/rehandoff-decision)$/)
  if (after) {
    await wait(300)
    const n = Number(after[1] ?? after[3])
    const late = afterQuotes.get(n)
    if (after[2] === 'post-handoff-quotes') {
      json(200, { data: late ? [late] : [] })
      return true
    }
    const key = String(req.headers['idempotency-key'] ?? '')
    const { decision, reason, rfqVendorIds } = await readJson(req) as Record<string, any>
    const first = sentToErp.get(n)
    const out = first?.excluded.find((e: any) => e.rfqVendorId === rfqVendorIds?.[0])
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    else if (!key) fail('VALIDATION_FAILED', 'Idempotency-Key가 필요합니다.')
    else if (transfers.has(key)) json(200, { data: transfers.get(key) })
    else if (after[2]) {
      if (!first || !out) fail('NOT_FOUND', '이 품목행의 견적요청 업체를 찾을 수 없습니다.')
      else if (!first.asked) {
        first.asked = true
        fail('VENDOR_NOT_REGISTERED', 'ERP에 등록되지 않은 거래처입니다.')
      } else {
        const t = draftMore(n, { ...out, quoteId: 'q-3' })
        transfers.set(key, { draftId: t.draftId, versionNo: 1, payloadHash: hashOf(t), targets: t.targets, excluded: [] })
        json(200, { data: transfers.get(key) })
      }
    } else if (!reason?.trim()) fail('REASON_REQUIRED', '사유를 입력해 주세요.')
    else if (!late || late.rehandoffDecision === 'REAPPLY') fail('NOT_POST_HANDOFF', 'ERP 전송이 끝난 뒤 온 견적이 아닙니다.')
    else if (reason.includes('확인 전')) fail('NO_VALID_QUOTE', '확인이 끝난 최신 유효 견적만 재반영할 수 있습니다.')
    else {
      late.rehandoffDecision = decision
      transfers.set(key, { quoteId: late.quoteId, rehandoffDecision: decision, draftId: decision === 'REAPPLY' ? draftMore(n, late).draftId : null })
      json(200, { data: transfers.get(key) })
    }
    return true
  }

  // U-072, U-073, U-082. PR-2026-1025에는 여러 업체의 견적이 있음. PR-2026-1013은 끝나기 전에 만든 비교표가 있음
  const comparing = url.pathname.match(/^\/api\/v1\/(?:purchase-request-lines\/line-(\d+)\/comparisons|comparisons\/cmp-(\d+)-(\d+))$/)
  if (!comparing) return false
  const n = Number(comparing[1] ?? comparing[2])
  const { made, names, closed } = line(n)
  if (n === 1013 && !comparisons.get(n)!.length) compare(n, made, names, '2026-12-24')
  await wait(400)
  if (req.method === 'POST') {
    if (req.headers['x-xsrf-token'] !== 'mock-csrf') fail('FORBIDDEN', '요청을 확인하지 못했습니다.')
    else if (closed) fail('LINE_CLOSED', '끝난 업무입니다.')
    else {
      const { assumedOrderDate } = await readJson(req) as { assumedOrderDate?: string }
      if (![1002, 1025].includes(n)) fail('NO_VALID_QUOTE', '받은 견적이 없습니다.')
      else json(200, { data: compare(n, made, names, assumedOrderDate ?? new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)) })
    }
    return true
  }
  const all = comparisons.get(n) ?? []
  const found = all[Number(comparing[3]) - 1]
  if (comparing[1]) json(200, { data: all.slice(-1).map(({ quoteComparisonId, versionNo, assumedOrderDate, calendarKey, createdAt }) => ({ quoteComparisonId, versionNo, assumedOrderDate, calendarKey, createdAt })), meta: { nextCursor: null } })
  else if (found) json(200, { data: found })
  else fail('NOT_FOUND', '비교표를 찾을 수 없습니다.')
  return true
}
