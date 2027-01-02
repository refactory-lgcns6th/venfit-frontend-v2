import { Fragment, useEffect, useRef, useState, type RefObject } from 'react'
import { undecidedOf, type AfterQuote } from './after'
import { AfterQuotes } from './AfterQuotes'
import { api, goneOf, type ApiError } from './api'
import { Card } from './Card'
import { whenOf } from './format'
import { ReceiptForm } from './ReceiptForm'
import { ResendForm } from './ResendForm'
import { excludedOf, keyFor, unsure, type Targets } from './select'
import { addableOf, keptOut, openOf, receiptOf, recheckedOf, resentOf, resolutionOf, settledOf, stateOf, unaddedOf, uncheckedOf, unsentOf, unsettledOf, type Checked, type Receipt, type Transfer } from './transfer'

const keys = new Map<string, string>() // 응답을 못 받고 다시 눌러도 한 번만 저장되게 화면 밖에 둠
type Done = { said?: string; error?: string; unread?: string } | void
// 품목마다 처리하는 중인 요청. 그사이 카드가 새로 나와도 끝난 뒤에 읽어 옛 목록을 승인하지 않게 함
export const running = new Map<string, { what: string; done: Promise<Done> }>()
const nameOf = (r: Receipt) => r.vendorName ?? '업체명 없음'

const LOADING = 'ERP 접수 결과를 불러오고 있어요.'
const LOST = '방금 요청이 처리됐는지도 확인하지 못했어요.'

// 업체별 접수 결과와 보내지 않은 견적
export function Receipts({ transfer: t }: { transfer: Transfer }) {
  return (
    <>
      {t.receipts.length > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th>접수 결과</th></tr></thead>
            <tbody>
              {t.receipts.map((r) => (
                <tr key={r.handoffReceiptId}>
                  <th scope="row" className="vname"><b>{nameOf(r)}</b></th>
                  <td className="why">{receiptOf(r)}{r.lastCheckedAt && <span className="sub">마지막 확인 {whenOf(r.lastCheckedAt)}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {t.status !== 'APPROVAL_WAIT' && t.excluded.length > 0 && <div className="card-note"><p>보내지 않은 견적: {excludedOf(t).join(', ')}</p></div>}
    </>
  )
}

// 선정한 품목의 ERP 전송과 업체별 접수 결과(U-022, U-097)
export function TransferCard({ lineId, held, from, onStay, onGone, onSignedOut }: { lineId: string; held: boolean; /* 보류 중 */ from?: RefObject<HTMLElement | null>; /* 방금 선정한 카드 */ onStay: () => void; onGone: () => void; /* 위의 표도 볼 수 없게 됐을 수 있음 */ onSignedOut: () => void }) {
  const [list, setList] = useState<Transfer[]>()
  const [busy, setBusy] = useState<string | undefined>(LOADING)
  const [stale, setStale] = useState(false) // 결과를 새로 읽지 못함
  const [error, setError] = useState<string>()
  const [said, setSaid] = useState<string>()
  const [open, setOpen] = useState<string>() // 직접 정하는 접수
  const [tries, setTries] = useState(0)
  const [round, setRound] = useState(0) // 보낼 목록을 다시 읽음
  const box = useRef<HTMLElement>(null)
  const live = useRef<HTMLDivElement>(null)
  const shown = useRef(false)
  const opened = useRef<string>(undefined) // 그만두면 누른 버튼으로 초점을 돌려줌

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    const doing = running.get(lineId)
    let ended: Done
    setBusy(doing?.what ?? LOADING)
    if (doing) setSaid(undefined)
    Promise.resolve(doing?.done)
      .then((done) => {
        ended = done
        return api<{ erpTransfers: { draftId: string }[] }>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}`, { signal })
      })
      .then(({ erpTransfers }) => Promise.all(erpTransfers.map((t) => api<Transfer>('GET', `/erp-transfers/${encodeURIComponent(t.draftId)}`, { signal }))))
      .then((data) => {
        setList(data.reverse()) // 오래된 전송부터 옴
        setStale(false)
        setRound((n) => n + 1)
        setSaid(ended?.said)
        setError(ended?.error)
        setBusy(undefined)
        if (ended) onGone() // 전송이 끝나면 진행 단계가 바뀜
      }, (e: ApiError) => {
        if (signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        if (goneOf(e, '')) onGone()
        setStale(true)
        if (ended) { // 다시 불러오다 또 실패하면 앞서 알린 말을 남김
          setSaid(ended.said)
          setError(ended.unread)
        }
        setBusy(undefined)
      })
    return () => stop.abort()
  }, [lineId, tries])

  // 아래쪽 입력칸에서 누르면 카드 위쪽의 안내가 화면 밖에 있을 수 있음
  useEffect(() => {
    if (busy && box.current!.contains(document.activeElement)) live.current!.scrollIntoView({ block: 'nearest' })
    if (busy || shown.current) return
    shown.current = true
    if (!from?.current?.contains(document.activeElement)) return
    box.current!.focus({ preventScroll: true }) // 방금 선정했으면 처음 읽은 결과를 바로 보여 줌
    box.current!.scrollIntoView({ block: 'nearest' })
  }, [busy])

  const hold = () => {
    onStay()
    box.current!.focus({ preventScroll: true }) // 처리하는 동안 누른 버튼을 쓸 수 없음
  }

  // 성공과 실패 모두 지금 결과를 다시 읽음. work가 돌려준 말이 없으면 읽은 결과로 말함
  const run = async (what: string, t: Transfer, work: (path: string) => Promise<string | void>, refused: (e: ApiError) => string) => {
    hold()
    setBusy(what)
    setError(undefined)
    setSaid(undefined)
    const done = finish(t, work, refused)
    running.set(lineId, { what, done })
    await done.finally(() => running.delete(lineId))
  }
  const finish = async ({ draftId }: Transfer, work: (path: string) => Promise<string | void>, refused: (e: ApiError) => string): Promise<Done> => {
    const path = `/erp-transfers/${encodeURIComponent(draftId)}`
    let text: string | void = undefined
    let failed: string | undefined
    let lost = false // 처리됐는지 모름
    try {
      text = await work(path)
    } catch (e) {
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      failed = refused(e as ApiError)
      lost = unsure(e as ApiError)
    }
    const error = failed
    const unread = lost ? LOST : failed // 읽지 못하면 지금 결과를 보라고 안내할 수 없음
    try {
      const now = await api<Transfer>('GET', path)
      setList((old) => old!.map((t) => t.draftId === draftId ? now : t))
      setStale(false)
      onGone()
      if (!failed) text ??= recheckedOf(now)
    } catch (e) {
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      if (goneOf(e as ApiError, '')) onGone()
      setStale(true)
      failed = unread
    }
    setRound((n) => n + 1)
    const said = text ?? undefined
    setSaid(said)
    setError(failed)
    setBusy(undefined)
    return { said, error, unread } // 새 카드는 결과를 따로 읽으므로 처음 문구를 넘김
  }

  // U-098. 결과만 다시 물어보고 견적을 다시 보내지 않음
  const recheck = (t: Transfer) => run('ERP에 다시 확인하고 있어요.', t, async (path) => { await api('POST', `${path}/reconcile`, { body: {}, idempotencyKey: crypto.randomUUID() }) }, uncheckedOf)

  // U-147
  const settle = (t: Transfer, r: Receipt, checked: Checked) => run('저장하고 있어요.', t, async (path) => {
    const target = `${path}/receipts/${encodeURIComponent(r.handoffReceiptId)}/resolve`
    const body = resolutionOf(checked)
    return settledOf(await api<Parameters<typeof settledOf>[0]>('POST', target, { body, idempotencyKey: keyFor(keys, target + JSON.stringify(body)) }))
  }, unsettledOf)

  // U-129. 접수되지 않았거나 다르게 접수된 업체, 그사이 새 견적을 보낸 업체로 새 목록을 만듦. 만들기만 하고 보내지 않음
  const prepare = (t: Transfer) => run('보낼 견적을 준비하고 있어요.', t, async (path) => {
    const found = await api<Targets>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/erp-transfer-targets`)
    const kept = keptOut(found)
    const again = t.status !== 'REPLY_REVIEW_WAIT' // 새 회신만 기다리는 전송은 앞서 뺀 업체를 되돌리지 않음
    const { targets } = await api<Pick<Targets, 'targets'>>('PATCH', path, { body: { excluded: again ? [] : kept }, ifMatch: found.payloadHash })
    return targets.length ? `목록을 새로 준비했어요. 아직 보내지 않았어요.${again && kept.length ? ' 앞서 뺀 견적도 보낼 수 있으면 다시 넣었어요.' : ''}` : '보낼 수 있는 견적이 없어요. 업체가 새로 보낸 견적이 있으면 회신에서 금액과 납기를 먼저 확인해 주세요.'
  }, unsentOf)
  const exclude = (t: Transfer, found: Targets, out: { rfqVendorId: string; reason: string }) => run('저장하고 있어요.', t, async (path) => {
    await api('PATCH', path, { body: { excluded: [...keptOut(found), out] }, ifMatch: found.payloadHash })
    return '보낼 목록에서 뺐어요.'
  }, unsentOf)

  // U-131
  const send = (t: Transfer, { versionNo, payloadHash }: Targets) => run('ERP로 보내고 있어요.', t, async (path) => {
    const body = { versionNo, approvedPayloadHash: payloadHash }
    const { status } = await api<{ status: string }>('POST', `${path}/approve`, { body, idempotencyKey: keyFor(keys, path + JSON.stringify(body)) })
    return resentOf(status)
  }, (e) => unsentOf(e) + (unsure(e) ? ' 같은 목록을 다시 승인해도 두 번 보내지 않아요.' : ''))

  // 새 전송이 생길 수 있는 요청. 끝나면 전송을 모두 다시 읽음
  const make = (what: string, work: () => Promise<string>, refused: (e: ApiError) => string) => {
    hold()
    setError(undefined)
    const done = work().then((said): Done => ({ said }), (e: ApiError): Done => {
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const error = refused(e)
      return { error, unread: unsure(e) ? LOST : error }
    }).finally(() => running.delete(lineId))
    running.set(lineId, { what, done })
    setTries((n) => n + 1)
  }

  // U-130. 앞선 전송은 그대로 두고 새 전송을 만듦. 만들기만 하고 보내지 않음
  const add = (rfqVendorId: string) => make('추가로 보낼 목록을 만들고 있어요.', async () => {
    const path = `/purchase-request-lines/${encodeURIComponent(lineId)}/erp-transfer-drafts`
    await api('POST', path, { body: { rfqVendorIds: [rfqVendorId] }, idempotencyKey: keyFor(keys, path + rfqVendorId + list!.length) })
    return '추가로 보낼 목록을 만들었어요. 아직 보내지 않았어요.'
  }, unaddedOf)

  // U-066. 앞 전송을 끝낸 뒤 같은 이유로 다시 정하면 새 요청이어야 해서 맨 위 전송을 키에 넣음
  const decide = (quote: AfterQuote, again: boolean, reason: string) => make('저장하고 있어요.', async () => {
    const path = `/quotes/${encodeURIComponent(quote.quoteId)}/rehandoff-decision`
    const body = { decision: again ? 'REAPPLY' : 'KEEP', reason }
    await api('POST', path, { body, idempotencyKey: keyFor(keys, list![0].draftId + path + JSON.stringify(body)) })
    return again ? `${quote.vendorName}의 새 견적으로 보낼 목록을 만들었어요. 승인해야 ERP로 보내요.` : `${quote.vendorName}의 새 견적은 보내지 않기로 했어요.`
  }, undecidedOf)

  const active = list?.some((t) => !['DONE', 'CLOSED'].includes(t.status)) ?? false
  const addable = active || stale || !list ? [] : addableOf(list)
  const headOf = (t: Transfer) => (list!.length > 1 && t.approvedAt ? `${whenOf(t.approvedAt)}에 승인한 전송. ` : '') + stateOf(t)
  const unread = stale || list?.some((t) => t.status === 'EXECUTING' && !openOf(t)) // 아직 보내는 중이라 다시 물어볼 접수가 없음
  return (
    <Card title="ERP 전송 결과" box={box}>
      <div ref={live} role="status" className="card-body">
        {busy && <p className="muted">{busy}</p>}
        {stale && !busy && <p className="err">ERP 접수 결과를 불러오지 못했어요.{list && ' 아래는 앞서 확인한 결과예요.'}</p>}
        {error && <p className="err">{error}</p>}
        {said && <p>{said}</p>}
        {list && !stale && <p>{list.length ? headOf(list[0]) : 'ERP로 보낸 기록이 없어요.'}</p>}
      </div>
      {list?.map((t, i) => {
        const unknown = t.receipts.filter((r) => r.status === 'UNKNOWN')
        const typing = unknown.find((r) => r.handoffReceiptId === open)
        return (
          <Fragment key={t.draftId}>
            {i > 0 && <div className="card-part"><div className="card-body"><p>{headOf(t)}</p></div></div>}
            <Receipts transfer={t} />
            {typing && <ReceiptForm key={typing.handoffReceiptId} receiptId={typing.handoffReceiptId} name={nameOf(typing)} locked={!!busy} onSave={(checked) => void settle(t, typing, checked)} onClose={() => setOpen(undefined)} />}
            {openOf(t) && (
              <div className="card-foot">
                <button type="button" className="btn btn-sec" disabled={!!busy} onClick={() => void recheck(t)}>ERP에 다시 확인</button>
                {!typing && unknown.map((r) => <button key={r.handoffReceiptId} type="button" className="btn btn-sec" disabled={!!busy} autoFocus={opened.current === r.handoffReceiptId} onClick={() => { onStay(); opened.current = r.handoffReceiptId; setOpen(r.handoffReceiptId) }}>{nameOf(r)} 접수 결과 직접 정하기</button>)}
              </div>
            )}
            {i === 0 && !openOf(t) && ['CORRECTION_WAIT', 'REPLY_REVIEW_WAIT'].includes(t.status) && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={!!busy} onClick={() => void prepare(t)}>다시 보낼 견적 준비하기</button></div>}
            {i === 0 && !stale && t.status === 'APPROVAL_WAIT' && <ResendForm lineId={lineId} draftId={t.draftId} held={held} round={round} received={list.flatMap((x) => x.receipts).filter((r) => r.status === 'RECEIVED').map((r) => r.rfqVendorId)} locked={!!busy} onStay={onStay} onGone={onGone} onPrepare={() => void prepare(t)} onExclude={(found, out) => void exclude(t, found, out)} onSend={(found) => void send(t, found)} onSignedOut={onSignedOut} />}
          </Fragment>
        )
      })}
      {addable.length > 0 && (
        <div className="card-part">
          <div className="card-body"><p>ERP 거래처로 등록된 것을 확인하지 못해 보내지 않은 업체가 있어요. 그사이 등록됐으면 추가로 보낼 수 있어요.</p></div>
          <div className="card-foot">{addable.map((v) => <button key={v.rfqVendorId} type="button" className="btn btn-sec" disabled={!!busy} onClick={() => add(v.rfqVendorId)}>{v.vendorName} 추가로 보낼 목록 만들기</button>)}</div>
        </div>
      )}
      {!!list?.length && !stale && <AfterQuotes lineId={lineId} round={round} active={active} locked={!!busy} onStay={onStay} onRetry={hold} onGone={onGone} onDecide={decide} onSignedOut={onSignedOut} />}
      {unread && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={!!busy} onClick={() => { hold(); setTries((n) => n + 1) }}>다시 불러오기</button></div>}
    </Card>
  )
}
