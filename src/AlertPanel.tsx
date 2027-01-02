import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { apiPart, ApiError, goneOf, requestIdOf, type Gone, type Me } from './api'
import { amount, momentOf, specsOf } from './format'
import { hideShown, holdsEnded, watchHolds } from './hold'
import { HoldPanel } from './HoldPanel'
import { targetsOf, type AlertDetail } from './notifications'
import { Panel } from './Panel'
import { closedOf, type Closed } from './recommend'
import { progressOf } from './stages'
import { stateOf, type Transfer } from './transfer'
import { Receipts } from './TransferCard'

type Line = Closed & { purchaseRequestLineId: string; lineNo: number; itemName: string; specs?: unknown; requestedQty?: string; requestedUom?: string; stage?: string | null; evalRunStatus?: string | null; onHold: boolean }
type Request = { erpPrNo: string; asOf: string; lines: Line[] }
type Read = { request?: Request; transfer?: Transfer; partial: boolean }

// 알림, 첫 화면의 할 일, 대화의 PR 번호에서 여는 구매요청 상세(U-021)나 ERP 전송 결과(U-097). 보류와 재개만 여기서 하고 나머지는 품목의 대화에서 함
export function AlertPanel({ me, detail, changes = 0, onClose, onSignedOut }: { me: Pick<Me, 'empNo' | 'displayName'>; detail: AlertDetail | { requestNo: string; lineIds: string[] }; changes?: number /* 바뀌면 다시 읽음 */; onClose: () => void; onSignedOut: () => void }) {
  const [read, setRead] = useState<Read>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const [holding, setHolding] = useState<{ lineId: string; name: string; prNo: string; open: boolean }>() // 보류·재개를 연 품목. 닫은 뒤에는 누른 버튼을 찾는 데만 씀
  const opener = useRef<HTMLButtonElement>(null)
  const held = useSyncExternalStore(watchHolds, holdsEnded)
  const top = useRef<HTMLDivElement>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const sent = 'draftId' in detail
  const what = sent ? 'ERP 전송 결과' : '구매요청 상세'

  useEffect(() => {
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)])
    if (retry.current && document.activeElement === retry.current) top.current!.focus({ preventScroll: true }) // 다시 읽는 동안 버튼이 사라짐
    setState('loading')
    const load = async (): Promise<Read> => {
      if (sent) return { transfer: (await apiPart<Transfer>(`/erp-transfers/${encodeURIComponent(detail.draftId)}`, { signal })).data, partial: false }
      const { data: request, partial } = await apiPart<Request>(`/purchase-requests/${encodeURIComponent('requestNo' in detail ? await requestIdOf(detail.requestNo, signal) : detail.requestId)}`, { signal })
      if (request.lines.some((l) => !l.purchaseRequestLineId)) throw new ApiError('NOT_FOUND', '') // 담당에서 빠졌어도 본인 요청이면 요청자용 응답이 옴
      return { request, partial }
    }
    load().then(
      (now) => {
        if (stop.signal.aborted) return
        setRead(now)
        setGone(undefined)
        setState('done')
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = e.code === 'ERP_FORBIDDEN' ? { text: 'ERP에서 이 구매요청을 볼 권한이 없어요. ERP 담당자에게 권한을 확인해 주세요.' } : goneOf(e, sent ? '이 전송 결과를' : '이 구매요청을')
        setGone(gone)
        setState('failed')
        if (gone) setRead(undefined)
      },
    )
    return () => stop.abort()
  }, [tries, changes, held])

  useEffect(() => { if (holding && !holding.open) opener.current?.focus() }, [holding])

  const { request, transfer, partial } = read ?? {}
  const { targets, missing } = targetsOf(request?.lines ?? [], sent || !request ? [] : detail.lineIds)
  const again = state === 'failed' ? !gone || gone.again : state === 'done' && (partial || missing > 0 || transfer?.status === 'EXECUTING')
  if (holding?.open) return <HoldPanel me={me} prNo={holding.prNo} lineId={holding.lineId} itemName={holding.name} changes={changes + held} onClose={() => setHolding({ ...holding, open: false })} onSignedOut={onSignedOut} />
  return (
    <Panel title={what} onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{sent ? detail.prNo : request?.erpPrNo ?? '구매요청'}</b>{request && <span>품목 {request.lines.length}개 · {momentOf(request.asOf)} 기준</span>}</div>
      <div role="status" className="panel-state">
        {state === 'loading' && !read && <p className="muted">{what}를 불러오고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (read ? '최신 내용을 불러오지 못했어요. 아래는 앞서 확인한 내용이에요.' : `${what}를 불러오지 못했어요.`)}</p>}
        {partial && state !== 'failed' && <p>ERP에서 최신 내용을 확인하지 못해 저장된 내용을 보여 드려요.</p>}
        {missing > 0 && state !== 'failed' && <p>알림에 온 품목 {missing}개는 확인하지 못했어요.</p>}
        {transfer && <p>{stateOf(transfer)}</p>}
      </div>
      {again && <button type="button" className="btn btn-sec" ref={retry} onClick={() => setTries((n) => n + 1)}>다시 확인</button>}
      {request?.lines.map((l) => (
        <section className="panel-part" key={l.purchaseRequestLineId} aria-label={`${l.lineNo}번 ${l.itemName}`}>
          <h3 className="panel-sec">{l.lineNo}번 품목{targets.has(l.purchaseRequestLineId) && ' · 알림에 온 품목'}</h3>
          <div>
            <p><b>{l.itemName}</b></p>
            <p className="muted">{[amount(l.requestedQty, l.requestedUom), specsOf(l.specs)].filter(Boolean).join(' · ')}</p>
            <p>{closedOf(l) || [l.onHold && '보류 중', progressOf(l)].filter(Boolean).join(' · ')}</p>
          </div>
          {!closedOf(l) && <button type="button" className="btn btn-sec" aria-label={`${l.lineNo}번 ${l.itemName} 보류·재개`} ref={holding?.lineId === l.purchaseRequestLineId ? opener : undefined} onClick={() => {
            hideShown()
            setHolding({ lineId: l.purchaseRequestLineId, name: l.itemName, prNo: request.erpPrNo, open: true })
          }}>보류·재개</button>}
        </section>
      ))}
      {transfer && <div><Receipts transfer={transfer} /></div>}
      {read && <p className="muted">{sent ? '접수 결과를 정하거나 다시 보내려면' : '품목마다 대화가 따로 있어요. 이어서 진행하려면'} {sent && detail.here ? '대화에서 견적 비교하기를 눌러 주세요.' : '대화 찾기에서 PR 번호로 대화를 골라 주세요.'}</p>}
    </Panel>
  )
}
