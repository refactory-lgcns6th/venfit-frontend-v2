import { Fragment, useEffect, useRef, useState, type RefObject } from 'react'
import { api, type ApiError } from './api'
import { Card } from './Card'
import { whenOf } from './format'
import { ReceiptForm } from './ReceiptForm'
import { excludedOf, keyFor, unsure } from './select'
import { openOf, receiptOf, recheckedOf, resolutionOf, settledOf, stateOf, uncheckedOf, unsettledOf, type Checked, type Receipt, type Transfer } from './transfer'

const keys = new Map<string, string>() // 응답을 못 받고 다시 눌러도 한 번만 저장되게 화면 밖에 둠
const nameOf = (r: Receipt) => r.vendorName ?? '업체명 없음'

const LOADING = 'ERP 접수 결과를 불러오고 있어요.'

// 선정한 품목의 ERP 전송과 업체별 접수 결과(U-022, U-097)
export function TransferCard({ lineId, from, onStay, onSignedOut }: { lineId: string; from?: RefObject<HTMLElement | null>; /* 방금 선정한 카드 */ onStay: () => void; onSignedOut: () => void }) {
  const [list, setList] = useState<Transfer[]>()
  const [busy, setBusy] = useState<string | undefined>(LOADING)
  const [stale, setStale] = useState(false) // 결과를 새로 읽지 못함
  const [error, setError] = useState<string>()
  const [said, setSaid] = useState<string>()
  const [open, setOpen] = useState<string>() // 직접 정하는 접수
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLElement>(null)
  const live = useRef<HTMLDivElement>(null)
  const shown = useRef(false)
  const opened = useRef<string>(undefined) // 그만두면 누른 버튼으로 초점을 돌려줌

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    setBusy(LOADING)
    setError(undefined)
    setSaid(undefined)
    api<{ erpTransfers: { draftId: string }[] }>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}`, { signal })
      .then(({ erpTransfers }) => Promise.all(erpTransfers.map((t) => api<Transfer>('GET', `/erp-transfers/${encodeURIComponent(t.draftId)}`, { signal }))))
      .then((data) => {
        setList(data.reverse()) // 오래된 전송부터 옴
        setStale(false)
        setBusy(undefined)
      }, (e: ApiError) => {
        if (signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        setStale(true)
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
  const run = async (what: string, { draftId }: Transfer, work: (path: string) => Promise<string | void>, refused: (e: ApiError) => string) => {
    hold()
    setBusy(what)
    setError(undefined)
    setSaid(undefined)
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
    try {
      const now = await api<Transfer>('GET', path)
      setList((old) => old!.map((t) => t.draftId === draftId ? now : t))
      setStale(false)
      if (!failed) text ??= recheckedOf(now)
    } catch (e) {
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      setStale(true)
      if (lost) failed = undefined // 지금 결과를 보라고 안내할 수 없음
    }
    setSaid(text ?? undefined)
    setError(failed)
    setBusy(undefined)
  }

  // U-098. 결과만 다시 물어보고 견적을 다시 보내지 않음
  const recheck = (t: Transfer) => run('ERP에 다시 확인하고 있어요.', t, async (path) => { await api('POST', `${path}/reconcile`, { body: {}, idempotencyKey: crypto.randomUUID() }) }, uncheckedOf)

  // U-147
  const settle = (t: Transfer, r: Receipt, checked: Checked) => run('저장하고 있어요.', t, async (path) => {
    const target = `${path}/receipts/${encodeURIComponent(r.handoffReceiptId)}/resolve`
    const body = resolutionOf(checked)
    return settledOf(await api<Parameters<typeof settledOf>[0]>('POST', target, { body, idempotencyKey: keyFor(keys, target + JSON.stringify(body)) }))
  }, unsettledOf)

  const headOf = (t: Transfer) => (list!.length > 1 && t.approvedAt ? `${whenOf(t.approvedAt)}에 승인한 전송. ` : '') + stateOf(t)
  const unread = stale || list?.some((t) => t.status === 'EXECUTING' && !openOf(t)) // 아직 보내는 중이라 다시 물어볼 접수가 없음
  return (
    <Card title="ERP 전송 결과" box={box}>
      <div ref={live} role="status" className="card-body">
        {busy && <p className="muted">{busy}</p>}
        {stale && !busy && <p className="err">ERP 접수 결과를 불러오지 못했어요.{list && ' 아래는 앞서 확인한 결과예요.'}</p>}
        {error && <p className="err">{error}</p>}
        {said && <p>{said}</p>}
        {list && <p>{list.length ? headOf(list[0]) : 'ERP로 보낸 기록이 없어요.'}</p>}
      </div>
      {list?.map((t, i) => {
        const unknown = t.receipts.filter((r) => r.status === 'UNKNOWN')
        const typing = unknown.find((r) => r.handoffReceiptId === open)
        return (
          <Fragment key={t.draftId}>
            {i > 0 && <div className="card-body"><p>{headOf(t)}</p></div>}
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
            {typing && <ReceiptForm key={typing.handoffReceiptId} receiptId={typing.handoffReceiptId} name={nameOf(typing)} locked={!!busy} onSave={(checked) => void settle(t, typing, checked)} onClose={() => setOpen(undefined)} />}
            {openOf(t) && (
              <div className="card-foot">
                <button type="button" className="btn btn-sec" disabled={!!busy} onClick={() => void recheck(t)}>ERP에 다시 확인</button>
                {!typing && unknown.map((r) => <button key={r.handoffReceiptId} type="button" className="btn btn-sec" disabled={!!busy} autoFocus={opened.current === r.handoffReceiptId} onClick={() => { onStay(); opened.current = r.handoffReceiptId; setOpen(r.handoffReceiptId) }}>{nameOf(r)} 접수 결과 직접 정하기</button>)}
              </div>
            )}
          </Fragment>
        )
      })}
      {unread && <div className="card-foot"><button type="button" className="btn btn-sec" disabled={!!busy} onClick={() => { hold(); setTries((n) => n + 1) }}>다시 불러오기</button></div>}
    </Card>
  )
}
