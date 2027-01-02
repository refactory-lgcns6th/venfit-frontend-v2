import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { api, apiPage, goneOf, requestIdOf, type ApiError, type Gone, type Me } from './api'
import { approvedOf, isAbout, namesOf, recordOf, sourceOf, withNewest, type AuditRecord, type LineVendors, type Replied, type Trail } from './audit'
import { AuditSource } from './AuditSource'
import { momentOf } from './format'
import { Panel } from './Panel'

const REREAD = 10_000 // 카드에서 처리한 일이나 벤핏이 한 일의 기록이 늦게 남을 수 있어 열려 있는 동안 다시 읽음

type Props = { me: Me; prNo: string; lineId: string; changes: number; onClose: () => void; onSignedOut: () => void }

// U-023. 이 대화의 품목과 구매요청 전체에 남은 기록을 최신순으로 보여 줌
export function AuditPanel({ me, prNo, lineId, changes, onClose, onSignedOut }: Props) {
  const [trail, setTrail] = useState<Trail>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [older, setOlder] = useState<'loading' | 'failed'>() // 이전 기록을 더 읽는 중
  const [line, setLine] = useState<LineVendors & { first: number }>() // first는 읽기 시작할 때의 첫 기록 번호
  const [replies, setReplies] = useState<Replied[]>()
  const [approvals, setApprovals] = useState(new Map<string, string>()) // 승인 ID → 메일의 초안 ID. ERP 전송의 승인이면 빈 글자
  const [missed, setMissed] = useState<{ names?: boolean; mails?: boolean }>({}) // 기록의 업체나 메일을 찾는 데 필요한 조회가 실패함
  const [tries, setTries] = useState(0)
  const [checks, setChecks] = useState(0) // 늘어나면 기록만 다시 읽음. 딸린 조회에서 볼 수 없다고 하면 기록도 볼 수 없게 됐는지 확인함
  const [picked, setPicked] = useState('') // 고른 업체의 rfqVendorId
  const top = useRef<HTMLDivElement>(null)
  const foot = useRef<HTMLDivElement>(null)
  const requestId = useRef<string>(undefined)
  const id = useId()

  const inside = useRef(false)
  // 초점이 있던 칸이 사라질 수 있을 때 먼저 부름
  const keepFocus = () => { inside.current = !!top.current?.closest('.panel')?.contains(document.activeElement) }
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) top.current!.focus({ preventScroll: true })
    inside.current = false
  })

  const read = async (signal: AbortSignal, cursor?: string) => {
    requestId.current ??= await requestIdOf(prNo, signal)
    const { items, nextCursor } = await apiPage<AuditRecord>(`/purchase-requests/${encodeURIComponent(requestId.current)}/audit-trail?${new URLSearchParams({ purchaseRequestLineId: lineId, ...(cursor && { cursor }) })}`, { signal })
    return { records: items, cursor: nextCursor }
  }
  // 볼 수 없게 됐으면 기록을 가림
  const fail = (signal: AbortSignal, then: () => void) => (e: ApiError) => {
    if (signal.aborted) return
    if (e.code === 'AUTH_REQUIRED') return onSignedOut()
    const gone = goneOf(e, '업무 기록을')
    keepFocus()
    if (!gone) return then()
    setGone(gone)
    setState('failed')
    setTrail(undefined)
    setOlder(undefined)
  }
  useEffect(() => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    setState('loading')
    read(stop.signal).then((page) => {
      keepFocus()
      setTrail((old) => withNewest(old, page))
      setGone(undefined)
      setState('done')
      timer = setTimeout(setChecks, REREAD, (n: number) => n + 1)
    }, fail(stop.signal, () => { setGone(undefined); setState('failed') }))
    return () => { stop.abort(); clearTimeout(timer) }
  }, [prNo, lineId, changes, tries, checks])

  // U-023은 업체로 거르지 못해 업체를 고르면 끝까지 읽음
  const cursor = trail?.cursor
  const reading = !!cursor && (older === 'loading' || (!!picked && !older))
  useEffect(() => {
    if (!reading) return
    const stop = new AbortController()
    read(stop.signal, cursor).then((page) => {
      setTrail((old) => old && { ...old, records: [...old.records, ...page.records], cursor: page.cursor })
      setOlder(undefined)
    }, fail(stop.signal, () => setOlder('failed')))
    return () => stop.abort()
  }, [reading, cursor])

  const miss = (signal: AbortSignal, what: 'names' | 'mails') => (e: ApiError) => {
    if (signal.aborted) return
    if (e.code === 'AUTH_REQUIRED') return onSignedOut()
    setMissed((all) => ({ ...all, [what]: true }))
    if (goneOf(e, '')) setChecks((n) => n + 1)
  }
  // 기록에는 번호만 있어 업체 이름을 따로 읽음(U-022, U-059). 못 읽어도 기록은 보여 줌
  const first = trail?.first ?? 0
  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    const names = async () => {
      const line = await api<LineVendors>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}`, { signal })
      setLine({ ...line, first })
      if (line.rfq) setReplies(await api<Replied[]>('GET', `/rfqs/${encodeURIComponent(line.rfq.rfqId)}/replies`, { signal }))
      keepFocus()
      setMissed((all) => ({ ...all, names: false }))
    }
    names().catch(miss(signal, 'names'))
    return () => stop.abort()
  }, [lineId, changes, tries, first]) // 새 기록의 업체를 모를 수 있음
  // 승인 기록에는 어느 메일인지 없어 메일마다 승인 이력(U-052)을 읽어 찾음. 읽을 때마다 ERP를 확인하므로 모르는 승인이 있을 때만 읽고, 못 찾은 승인은 새 기록이 생기거나 다시 확인할 때 다시 찾음
  const unknown = trail?.records.filter((r) => r.kind === 'APPROVED' && !approvedOf(r, approvals)).map((r) => r.targetId).join() ?? ''
  useEffect(() => {
    if (!unknown || !line?.rfq || line.first !== first) return // 승인보다 먼저 읽은 초안 목록으로는 찾지 않음
    const stop = new AbortController()
    Promise.all(line.rfq.vendors.flatMap((v) => v.drafts).map(async ({ draftId }) => {
      const mail = await api<{ approvals: { approvalId: string }[] }>('GET', `/mail-drafts/${encodeURIComponent(draftId)}`, { signal: stop.signal })
      return mail.approvals.map((a) => [a.approvalId, draftId] as const)
    })).then((found) => {
      keepFocus()
      const mails = new Map(found.flat())
      // 메일마다 찾아도 없으면 ERP 전송의 승인임. 전송한 적이 없으면 아직 못 찾은 것임
      const others = unknown.split(',').filter((a) => !mails.has(a))
      const sent = !!line.erpTransfers?.length
      setApprovals((old) => new Map([...old, ...sent ? others.map((a) => [a, ''] as const) : [], ...mails]))
      setMissed((all) => ({ ...all, mails: !sent && !!others.length }))
    }, miss(stop.signal, 'mails'))
    return () => stop.abort()
  }, [unknown, line, first])

  const again = () => { top.current!.focus({ preventScroll: true }); setTries((n) => n + 1) } // 누른 버튼이 사라짐
  const more = () => { foot.current!.focus({ preventScroll: true }); setOlder('loading') }
  const records = trail?.records
  const names = line ? namesOf(line, replies, approvals) : new Map<string | number, string>()
  const vendors = line?.rfq?.vendors.filter((v) => v.vendorName) ?? []
  const own = line?.rfq && picked ? namesOf({ ...line, rfq: { ...line.rfq, vendors: vendors.filter((v) => v.rfqVendorId === picked) } }, replies, approvals) : names
  const shown = picked ? records?.filter((r) => isAbout(r, own)) : records
  const others = picked ? records?.filter((r) => !isAbout(r, names)).length : 0
  const lacking = !!records?.length && (missed.names || (missed.mails && unknown))
  return (
    <Panel title="업무 기록" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{prNo}</b><span>이 품목과 구매요청 전체에 남은 기록</span></div>
      <div role="status" className="panel-state">
        {state === 'loading' && !records && <p className="muted">업무 기록을 불러오고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (records ? '최신 기록을 불러오지 못했어요.' : '업무 기록을 불러오지 못했어요.')}</p>}
        {lacking && <p className="err">일부 기록의 업체나 메일을 확인하지 못했어요.</p>}
      </div>
      {((state === 'failed' && (!gone || gone.again)) || lacking) && <button type="button" className="btn btn-sec" onClick={again}>다시 확인</button>}
      {!!records?.length && !!vendors.length && (
        <div className="field">
          <label htmlFor={id}>업체</label>
          <select id={id} value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">전체</option>
            {vendors.map((v) => <option key={v.rfqVendorId} value={v.rfqVendorId}>{v.vendorName}</option>)}
          </select>
        </div>
      )}
      {!!shown?.length && (
        <ul className="evs">
          {records!.map((r, i) => {
            if (!shown.includes(r)) return null
            const { title, who, lines } = recordOf(r, names, me, approvedOf(r, approvals))
            const source = sourceOf(r, approvals)
            return (
              <li className="ev" key={trail!.first - i}>
                <div className="ev-top">{title}<span className="ev-side">{momentOf(r.createdAt)}</span></div>
                {lines.map((l, k) => <p key={k}>{l}</p>)}
                <p className="muted">{who}</p>
                {source && <AuditSource source={source} label={`${momentOf(r.createdAt)} ${title}`} onGone={() => setChecks((n) => n + 1)} onSignedOut={onSignedOut} />}
              </li>
            )
          })}
        </ul>
      )}
      {records && (
        <div className="panel-part" ref={foot} tabIndex={-1}>
          <div role="status">
            {reading && <p className="muted">이전 기록을 불러오고 있어요.</p>}
            {older === 'failed' && <p className="err">이전 기록을 불러오지 못했어요.</p>}
            {!cursor && !shown!.length && !(picked && lacking) && <p className="muted">{picked ? '이 업체의 기록이 없어요.' : '아직 남은 기록이 없어요.'}</p>}
            {!cursor && !!others && <p className="muted">품목 전체의 기록이나 어느 업체의 것인지 알 수 없는 기록 {others}건은 전체에서 볼 수 있어요.</p>}
          </div>
          {cursor && !reading && <button type="button" className="btn btn-sec" onClick={more}>{older === 'failed' ? '이전 기록 다시 확인' : '이전 기록 더 보기'}</button>}
        </div>
      )}
    </Panel>
  )
}
