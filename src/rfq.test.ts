import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askNoteOf, askRefusedOf, bodyOf, droppedOf, earliestDay, extendable, extended, jobOf, noticeNoteOf, noticeRefusedOf, noticeSeen, noticeWriting, noticesOf, quotedAny, rejectedOf, repliedTo, seenIn, sentAny, underway, valuesOf, written, type Dropped, type Rfq } from './rfq.ts'

const vendor = (vendorId: number, status: string, sentAt: string | null = null) => ({ rfqVendorId: `rv${vendorId}`, vendorId, vendorName: `업체${vendorId}`, status, drafts: status === 'SELECTED' ? [] : [{ draftId: `d${vendorId}`, kind: 'RFQ_MAIL', status: sentAt ? 'DONE' : 'APPROVAL_WAIT', sentAt }] })
const rfq = (...vendors: Rfq['vendors']): Rfq => ({ rfqId: 'r', replyDeadline: '2027-01-04T14:59:59Z', conditions: { deliveryPlace: '아산 1공장', paymentTerms: null }, vendors })
const now = new Date('2026-12-28T00:00:00Z')

test('고르기만 했거나 해제한 업체는 견적요청 중으로 보지 않음', () => {
  assert.deepEqual(underway(rfq(vendor(1, 'SELECTED'), vendor(2, 'REMOVED'), vendor(3, 'REPLY_WAIT'), vendor(4, 'NEW_STATUS'))).map((v) => [v.vendorId, v.text]), [[3, '회신 대기'], [4, '진행 중']])
  assert.deepEqual(underway(null), [])
  assert.deepEqual(underway(rfq(vendor(3, 'REPLY_WAIT'), vendor(4, 'NO_REPLY'), vendor(5, 'QUOTED'), vendor(6, 'QUOTE_REVIEW'))).map((v) => v.replied), [false, false, true, true]) // 회신한 업체가 있어야 비교함
})

test('메일을 거절한 업체는 승인 대기로 보이지 않음', () => {
  const draft = (status: string) => ({ draftId: 'd', kind: 'RFQ_MAIL', status })
  const rejected = { ...vendor(1, 'DRAFT_APPROVAL_WAIT'), drafts: [draft('WRITING')] }
  const again = { ...vendor(2, 'DRAFT_APPROVAL_WAIT'), drafts: [draft('WRITING'), draft('CLOSED')] } // 닫힌 초안은 보지 않음
  assert.deepEqual(underway(rfq(rejected, again)).map((v) => v.text), ['초안 수정 필요', '초안 수정 필요'])
})

test('보내기 전이거나 결과를 모르는 메일만 할 일로 봄', () => {
  const states = ['DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'SEND_RESULT_WAIT', 'REPLY_WAIT', 'ENDED']
  assert.deepEqual(underway(rfq(...states.map((s, i) => vendor(i, s)))).map((v) => v.open), [true, true, true, false, false])
  const again = { ...vendor(1, 'DRAFT_APPROVAL_WAIT'), drafts: [{ draftId: 'new', kind: 'RFQ_MAIL', status: 'APPROVAL_WAIT' }, { draftId: 'old', kind: 'RFQ_MAIL', status: 'CLOSED' }] }
  assert.deepEqual(underway(rfq(again)).map((v) => v.draftId), ['new']) // 닫힌 초안은 열지 않음
  const closed = (status: string) => ({ ...vendor(1, status), drafts: [{ draftId: 'old', kind: 'RFQ_MAIL', status: 'CLOSED' }, { draftId: 'last', kind: 'RFQ_MAIL', status: 'CLOSED' }, { draftId: 'gone', kind: 'RFQ_MAIL', status: 'SUPERSEDED' }, { draftId: 'ask', kind: 'REINQUIRY_MAIL', status: 'CLOSED' }] })
  assert.deepEqual(underway(rfq(closed('ENDED'), closed('DRAFT_APPROVAL_WAIT'))).map((v) => [v.draftId, v.open]), [['last', false], [undefined, true]]) // 끝난 업무에서는 마지막 메일의 결과를 봄
  const ended = { ...vendor(1, 'ENDED'), drafts: [...vendor(1, 'ENDED', 't').drafts, { draftId: 'old', kind: 'RFQ_MAIL', status: 'CLOSED' }] }
  assert.deepEqual(underway(rfq(ended)).map((v) => v.draftId), ['d1']) // 보낸 메일이 있으면 그것을 봄
})

test('보낸 뒤에만 회신을 볼 수 있고, 답변할 질문과 확인하지 못한 회신을 알림', () => {
  const states = ['DRAFT_APPROVAL_WAIT', 'SEND_HOLD', 'SEND_RESULT_WAIT', 'REPLY_CHECK_WAIT', 'ENDED']
  assert.deepEqual(underway(rfq(...states.map((s, i) => vendor(i, s)))).map((v) => [v.mailed, v.unsure]), [[false, false], [false, false], [true, false], [true, true], [false, false]])
  assert.equal(underway(rfq(vendor(1, 'ENDED', '2026-12-27T00:00:00Z')))[0].mailed, true) // 끝난 업무도 보낸 적이 있으면 회신을 볼 수 있음
  const asked = (id: number) => ({ ...vendor(id, 'REPLY_WAIT'), needsBuyerReply: true })
  assert.deepEqual(underway(repliedTo(rfq(asked(1), asked(2)), 'rv1')).map((v) => v.needsReply), [false, true])
})

test('업체마다 초안을 다 써야 결과가 나온 것으로 봄', () => {
  const v = (vendorId: number, ...drafts: [string, string][]) => ({ ...vendor(vendorId, 'DRAFT_APPROVAL_WAIT'), drafts: drafts.map(([kind, status], i) => ({ draftId: `d${i}`, kind, status })) })
  const now = rfq(v(1, ['RFQ_MAIL', 'APPROVAL_WAIT']), v(2, ['RFQ_MAIL', 'DONE'], ['REINQUIRY_MAIL', 'DONE'], ['REINQUIRY_MAIL', 'WRITING']), v(3, ['RFQ_MAIL', 'CLOSED']))
  assert.deepEqual([[1], [1, 2], [1, 3], [1, 4]].map((ids) => written(now, 'RFQ_MAIL', ids)), [true, true, false, false])
  assert.equal(written(now, 'REINQUIRY_MAIL', ['rv2']), false) // 앞서 보낸 재문의를 새 결과로 보지 않음
  assert.equal(written(null, 'RFQ_MAIL', [1]), false)
})

test('고치지 않은 칸은 저장된 값을 보내고, 비운 칸은 비움', () => {
  assert.deepEqual(valuesOf(rfq(vendor(1, 'DRAFT_APPROVAL_WAIT')), {}, now), { deadline: '2027-01-04', deliveryPlace: '아산 1공장', paymentTerms: '' })
  assert.equal(valuesOf(rfq(), { deliveryPlace: '' }, now).deliveryPlace, '')
  assert.equal(valuesOf(rfq(vendor(1, 'DRAFT_APPROVAL_WAIT')), {}, new Date('2027-01-05T00:00:00Z')).deadline, '') // 지난 기한은 다시 쓰지 않음
  assert.equal(valuesOf(rfq(vendor(1, 'SELECTED')), {}, now).deadline, '') // 백엔드가 넣은 기본 기한
  assert.equal(valuesOf(null, {}, now).deadline, '')
})

test('한 곳이라도 보냈으면 구매 조건을 보내지 않음', () => {
  const values = { deadline: '2027-01-04', deliveryPlace: ' 아산 ', paymentTerms: ' ' }
  assert.deepEqual(bodyOf(rfq(vendor(1, 'SELECTED')), [1], values), { vendorIds: [1], replyDeadline: '2027-01-04T23:59:59+09:00', conditions: { deliveryPlace: '아산', paymentTerms: undefined } })
  const sent = rfq(vendor(1, 'SELECTED'), vendor(2, 'REPLY_WAIT', '2026-12-27T00:00:00Z'))
  assert.ok(sentAny(sent))
  assert.ok(!sentAny(rfq(vendor(1, 'DRAFT_APPROVAL_WAIT')))) // 초안만 만든 업체
  assert.ok(!('conditions' in bodyOf(sent, [1], values)))
})

test('접수됐는지 모를 때만 같은 요청으로 다시 확인함', () => {
  for (const code of ['NETWORK', 'UNKNOWN', 23]) assert.equal(rejectedOf({ code, message: '' }).lost, true) // 시간 초과는 code가 숫자임
  assert.deepEqual(rejectedOf({ code: 'VALIDATION_FAILED', message: '기한이 지남' }), { text: '기한이 지남' })
  assert.equal(rejectedOf({ code: 'LINE_CLOSED', message: '' }).lost, undefined)
})

test('재문의 메일은 가장 나중 것을 보고, 보내기 전인지 앎', () => {
  const asked = (status: string, ...drafts: string[]) => underway(rfq({ ...vendor(1, status, '2026-12-20T00:00:00Z'), drafts: [...vendor(1, status, '2026-12-20T00:00:00Z').drafts, ...drafts.map((s, i) => ({ draftId: `a${i}`, kind: 'REINQUIRY_MAIL', status: s, sentAt: null }))] }))[0]
  assert.equal(asked('QUOTED').ask, undefined)
  assert.equal(asked('QUOTED', 'CLOSED').ask, undefined)
  assert.deepEqual(asked('QUOTED', 'DONE', 'APPROVAL_WAIT').ask, { draftId: 'a1', open: true, unsent: true })
  assert.deepEqual(asked('QUOTED', 'WRITING').ask, { draftId: 'a0', open: true, unsent: true, writing: true })
  assert.deepEqual(asked('QUOTED', 'EXECUTING').ask, { draftId: 'a0', open: true, unsent: false })
  assert.deepEqual(asked('QUOTED', 'DONE', 'SUPERSEDED').ask, { draftId: 'a0', open: false, unsent: false })
  assert.deepEqual(asked('ENDED', 'CLOSED').ask, { draftId: 'a0', open: false, unsent: false })
  assert.equal(asked('QUOTED', 'APPROVAL_WAIT').draftId, 'd1') // 견적요청 메일은 그대로임
})

test('재문의 초안을 쓰는 중인지, 다 썼는지, 아직 나오지 않았는지 구분함', () => {
  const made = { rfqVendorId: 'rv1', before: 'a0' }
  const now = (draftId: string, unsent = true) => ({ draftId, unsent })
  const off = { running: false, held: false }
  assert.match(askNoteOf({ ...off, running: true })!.text, /쓰고 있어요/)
  const paused = askNoteOf({ running: true, held: true, stuck: { text: '멈춤', paused: true, recheck: true } })!
  assert.match(paused.text, /재개하면/)
  assert.equal(paused.again, true)
  assert.deepEqual(askNoteOf({ running: true, held: false, stuck: { text: '모름', recheck: true } }), { text: '모름', error: true, again: true })
  assert.equal(askNoteOf({ running: true, held: false, stuck: { text: '멈춤', paused: true, recheck: true } })!.text, '멈춤') // 보류한 것을 아직 모름
  assert.deepEqual(askNoteOf({ ...off, stuck: { text: '거절', refused: true } }), { text: '거절', error: true, again: undefined })
  assert.equal(askNoteOf(off, now('a1')), undefined)
  assert.match(askNoteOf({ ...off, made }, now('a1'))!.text, /만들었어요/)
  assert.equal(askNoteOf({ ...off, made }, now('a1', false)), undefined) // 보낸 뒤에는 말하지 않음
  assert.match(askNoteOf({ ...off, made }, now('a0'))!.text, /만들었어요/) // 보내지 못한 초안을 고쳐 씀
  for (const late of [undefined, now('a0', false)]) assert.equal(askNoteOf({ ...off, made }, late)!.again, true) // 앞서 보낸 메일만 보임
})

test('재문의를 거절한 까닭을 알리고, 전해졌는지 모르면 다시 확인하게 함', () => {
  assert.match(askRefusedOf({ code: 'SEND_LIMIT_REACHED', message: '서버 문장' }).text, /횟수를 모두 썼어요/)
  assert.equal(askRefusedOf({ code: 'VALIDATION_FAILED', message: '서버 문장' }).text, '서버 문장')
  assert.equal(askRefusedOf({ code: 'NETWORK', message: '' }).lost, true)
})

test('협상 메일 초안의 안내는 협상 중인 업체에만 하고, 나왔다가 닫힌 초안은 기다리지 않음', () => {
  const made = { rfqVendorId: 'rv1' }
  const nego = (status: string, ...drafts: string[]) => rfq({ ...vendor(1, status), drafts: drafts.map((s, i) => ({ draftId: `n${i}`, kind: 'NEGOTIATION_MAIL', status: s, sentAt: null })) })
  const noteOf = (r: Rfq, more = {}) => jobOf({ made: { ...made, seen: true, ...more }, held: false }, underway(r), '협상').note
  assert.match(noteOf(nego('NEGOTIATING', 'APPROVAL_WAIT'))!.text, /협상 메일 초안을 만들었어요/)
  assert.equal(noteOf(nego('NEGOTIATING'))!.again, true)
  assert.match(askNoteOf({ running: false, held: false, made, unread: true }, undefined, '협상')!.text, /불러오지 못했어요/)
  assert.equal(noteOf(nego('NEGOTIATING', 'CLOSED'), { out: true }), undefined)
  assert.equal(noteOf(nego('NEGOTIATING', 'WRITING'), { out: true }), undefined) // 거절함
  assert.equal(noteOf(nego('NEGOTIATING', 'WRITING'))!.again, true) // 조회가 늦음
  assert.equal(noteOf(nego('QUOTED', 'CLOSED')), undefined)
  assert.deepEqual(seenIn(nego('NEGOTIATING'), 'nego', made), { ...made, seen: true })
  assert.deepEqual(seenIn(nego('NEGOTIATING', 'APPROVAL_WAIT'), 'nego', made), { ...made, seen: true, out: true })
  assert.equal(seenIn(nego('NEGOTIATING', 'CLOSED'), 'nego', { ...made, out: true }).out, true)
  const running = jobOf({ task: { about: made }, held: false }, underway(nego('NEGOTIATING')), '협상')
  assert.deepEqual([running.writing, running.of, running.note?.text], ['rv1', 'rv1', '협상 메일 초안을 쓰고 있어요.'])
  assert.equal(jobOf({ task: { about: made }, held: false }, underway(nego('QUOTED')), '협상').note, undefined)
})

test('협상 메일을 요청한 목표를 알려 주고, 접수되지 않은 요청이면 알리지 않음', () => {
  const sent = underway(rfq(vendor(1, 'NEGOTIATING')))
  const about = { rfqVendorId: 'rv1', target: 't1' }
  assert.equal(jobOf({ task: { about }, held: false }, sent, '협상').target, 't1')
  assert.equal(jobOf({ made: { ...about, seen: true }, held: false }, sent, '협상').target, 't1')
  assert.equal(jobOf({ stuck: { text: '멈춤', about }, held: false }, sent, '협상').target, 't1')
  assert.equal(jobOf({ stuck: { text: '거절', refused: true, about }, held: false }, sent, '협상').target, undefined)
})

test('보내지 못하고 닫힌 협상 메일의 까닭은 그 카드가 사라진 뒤부터 협상을 다시 시작할 때까지 보임', () => {
  const at = (negotiating: boolean, draftId?: string) => [{ rfqVendorId: 'rv1', name: '가', negotiating, nego: draftId ? { draftId, open: false, unsent: false } : undefined }]
  const drops = new Map<string, Dropped>([['rv1', { draftId: 'n2', text: '거절' }]])
  assert.deepEqual(droppedOf(drops, at(true, 'n2')), [])
  assert.deepEqual(droppedOf(drops, at(true, 'n1')).map((d) => d.text), ['거절']) // 앞서 보낸 협상 메일이 있음
  assert.deepEqual(droppedOf(drops, at(false)).map((d) => d.text), ['거절'])
  assert.deepEqual(droppedOf(drops, at(true)), [])
  assert.equal(drops.size, 0)
})

test('메일을 보냈고 끝나지 않은 업체만 회신 기한을 늘리고, 기한이 지나도록 회신이 없는 업체를 구분함', () => {
  const sent = '2026-12-20T00:00:00Z'
  const late = '2026-12-27T14:59:59Z'
  const list = extendable(rfq({ ...vendor(1, 'NO_REPLY', sent), replyDeadline: late }, { ...vendor(2, 'QUOTED', sent), replyDeadline: late }, vendor(3, 'REPLY_WAIT', sent), vendor(4, 'DRAFT_APPROVAL_WAIT'), vendor(5, 'ENDED', sent), vendor(6, 'REMOVED', sent)), now)
  assert.deepEqual(list.map((v) => [v.rfqVendorId, v.overdue]), [['rv1', true], ['rv2', false], ['rv3', false]])
  assert.match(list[0].text, /^미회신 · 2026년 12월 27일.*까지 · 기한 지남$/)
  assert.equal(list[2].text, '회신 대기 · 회신 기한 없음')
  assert.deepEqual(extendable(null), [])
})

test('기한이 지나도 회신 대기와 확인 대기 업체는 연장만 가능함', () => {
  const statuses = ['REPLY_WAIT', 'REPLY_CHECK_WAIT', 'NO_REPLY', 'DEADLINE_DECISION_WAIT']
  const vendors = statuses.map((status, i) => ({ ...vendor(i + 1, status, '2026-12-20T00:00:00Z'), replyDeadline: '2026-12-27T14:59:59Z' }))
  assert.deepEqual(extendable(rfq(...vendors), now).map((v) => v.overdue), [false, false, true, true])
})

test('견적서를 받은 업체가 있을 때만 받은 견적으로 진행함', () => {
  for (const status of ['QUOTE_REVIEW', 'NEGOTIATING', 'QUOTED']) assert.equal(quotedAny(rfq(vendor(1, 'NO_REPLY'), vendor(2, status))), true, status)
  assert.equal(quotedAny(rfq(vendor(1, 'NO_REPLY'), vendor(2, 'REPLY_CHECK_WAIT'), vendor(3, 'REPLIED_NO_QUOTE'), vendor(4, 'DECLINED'))), false)
})

test('새 회신 기한은 지금과 고른 업체의 기한보다 모두 뒤인 첫날부터 고름', () => {
  assert.equal(earliestDay([], now), '2026-12-28')
  assert.equal(earliestDay([undefined, '2027-01-04T14:59:59Z', '2027-01-02T14:59:59Z'], now), '2027-01-05') // 그날이 끝날 때가 기한이면 다음 날부터
  assert.equal(earliestDay(['2027-01-04T03:00:00Z'], now), '2027-01-04')
})

test('고른 업체의 기한이 모두 보낸 기한까지 늘어났을 때만 늘린 것으로 봄', () => {
  const at = (id: number, replyDeadline: string | null) => ({ ...vendor(id, 'REPLY_WAIT'), replyDeadline })
  const to = '2027-01-10T23:59:59+09:00'
  assert.equal(extended(rfq(at(1, '2027-01-10T14:59:59Z'), at(2, '2027-01-12T14:59:59Z')), { ids: ['rv1', 'rv2'], to }), true)
  assert.equal(extended(rfq(at(1, '2027-01-10T14:59:59Z'), at(2, '2027-01-04T14:59:59Z')), { ids: ['rv1', 'rv2'], to }), false)
  assert.equal(extended(rfq(at(1, null)), { ids: ['rv1'], to }), false)
  assert.equal(extended(rfq(), { ids: ['rv1'], to }), false)
})

test('통지 메일은 견적요청을 보낸 업체에만 쓰고, 쓰다 멈췄거나 거절한 초안은 다시 만듦', () => {
  const notice = (id: number, ...statuses: string[]) => {
    const v = vendor(id, 'ENDED', '2026-12-26T00:00:00Z')
    return { ...v, drafts: [...v.drafts, ...statuses.map((status, i) => ({ draftId: `t${id}-${i}`, kind: 'NOTICE_MAIL', status }))] }
  }
  const all = noticesOf(rfq(vendor(1, 'ENDED'), vendor(2, 'SELECTED'), notice(3), notice(4, 'WRITING'), notice(5, 'CLOSED', 'APPROVAL_WAIT', 'SUPERSEDED'), notice(6, 'EXECUTING'), notice(7, 'DONE')))
  assert.deepEqual(all.map((v) => [v.rfqVendorId, v.draftId, v.pickable, v.open, v.unsent, v.text]), [
    ['rv3', undefined, true, false, false, '초안 없음'], ['rv4', 't4-0', true, true, false, '초안 미완성'], ['rv5', 't5-1', false, true, true, '승인 대기'], ['rv6', 't6-0', false, true, false, '발송 중'], ['rv7', 't7-0', false, false, false, '발송 완료'],
  ])
  assert.deepEqual(noticesOf(null), [])
})

test('통지 메일 초안이 나온 것을 본 뒤에만 만들었다고 알리고, 보낸 업체는 세지 않음', () => {
  const row = (id: string, over = {}) => ({ rfqVendorId: id, name: id, draftId: `t-${id}`, pickable: false, open: true, unsent: true, text: '', ...over })
  const made = { ids: ['a', 'b'] }
  const late = [row('a'), row('b', { pickable: true, unsent: false })]
  assert.deepEqual(noticeSeen(made, late), { ...made, seen: true })
  assert.deepEqual(noticeSeen(made, [row('a')]), { ...made, seen: true })
  assert.deepEqual([noticeWriting(made), noticeWriting(noticeSeen(made, late)), noticeWriting()], [['a', 'b'], [], []]) // 한 곳이 늦어도 읽은 뒤에는 다른 업체의 메일을 가리지 않음
  assert.deepEqual([noticeNoteOf(made, late, false)!.text, noticeNoteOf(made, late, true)!.text], ['만든 통지 메일 초안이 아직 나오지 않았어요.', '통지 메일 초안을 만들었는데 불러오지 못했어요.'])
  assert.equal(noticeNoteOf(made, late, false)!.again, true)
  const out = noticeSeen(made, [row('a'), row('b')])
  assert.equal(out.out, true)
  assert.equal(noticeSeen(out, late).out, true)
  assert.match(noticeNoteOf(out, [row('a'), row('b'), row('c')], false)!.text, /^2곳의 .*승인하기 전에는/)
  assert.match(noticeNoteOf(out, [row('a', { unsent: false }), row('b')], false)!.text, /^1곳의/)
  assert.equal(noticeNoteOf(out, [row('a', { unsent: false }), row('b', { unsent: false, pickable: true })], false), undefined)
})

test('통지 메일 초안을 만들지 않은 까닭을 알리고, 접수됐는지 모르면 다시 확인하게 함', () => {
  assert.match(noticeRefusedOf({ code: 'VENDOR_NOT_ELIGIBLE', message: '' }).text, /보내지 않은 곳/)
  assert.match(noticeRefusedOf({ code: 'ALREADY_SENT', message: '' }).text, /발송 결과/)
  assert.deepEqual(noticeRefusedOf({ code: 'REASON_REQUIRED', message: '사유를 입력해 주세요.' }), { text: '사유를 입력해 주세요.' })
  assert.equal(noticeRefusedOf({ code: 'NETWORK', message: '' }).lost, true)
})
