import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { whenOf } from './format'
import { basisOf, goalOf, needsAck, olderOf, rowsOf, standingOf, type Sync, type Target, type Targets, type Vendor } from './nego'
import { Panel } from './Panel'
import { TargetForm } from './TargetForm'
import { changing } from './useQuoteSave'

type Props = {
  empNo: string
  vendor: Vendor
  sync: Sync
  readOnly: boolean
  changes: number // 협상 목표가 바뀌었을 수 있을 때마다 늘어남
  onChanged: () => void
  onClose: () => void
  onSignedOut: () => void
}

// 한 업체의 협상 목표(U-136)
export function TargetPanel({ empNo, vendor, sync, readOnly, changes, onChanged, onClose, onSignedOut }: Props) {
  const path = `/rfq-vendors/${encodeURIComponent(vendor.rfqVendorId)}/negotiation-targets`
  const [versions, setVersions] = useState<Target[]>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [lost, setLost] = useState<string>() // 바꾸다가 볼 수 없게 된 까닭
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const stop = new AbortController()
    setState('loading')
    Promise.resolve(changing.get(path)).then(() => api<Targets>('GET', path, { signal: stop.signal })).then((data) => { // 닫기 전에 바꾸던 것이 끝난 뒤에 읽음
      setVersions(data.versions)
      setGone(undefined)
      setLost(undefined)
      setState('done')
    }, (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e, '이 협상 목표를')
      setGone(gone)
      if (gone) setVersions(undefined)
      setState('failed')
    })
    return () => stop.abort()
  }, [path, changes])

  // 쓰던 칸이 사라져도 초점을 패널 안에 둠
  const inside = !!top.current?.closest('.panel')?.contains(document.activeElement)
  useLayoutEffect(() => { if (inside && document.activeElement === document.body) top.current!.focus({ preventScroll: true }) })

  const now = versions?.[0]
  const old = olderOf(versions)
  const negotiating = vendor.negotiating && now?.status !== 'CLOSED' // 다른 곳에서 끝낸 협상은 목표가 닫혀 있음
  const stale = state === 'failed' || sync === 'failed'
  return (
    <Panel title="협상 목표" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{vendor.name}</b>{now && <span>목표 v{now.versionNo}{now.status === 'DONE' && now.approvedAt && ` · ${whenOf(now.approvedAt)} 승인`}</span>}</div>
      <div role="status" className="panel-state">
        {state === 'loading' && !now && <p className="muted">협상 목표를 불러오고 있어요.</p>}
        {state === 'failed' ? <p className="err">{lost ?? gone?.text ?? (now ? '최신 협상 목표를 불러오지 못했어요.' : '협상 목표를 불러오지 못했어요.')}</p> : sync === 'failed' && <p className="err">협상 상태를 다시 불러오지 못했어요.</p>}
        {state === 'done' && !now && <p>만든 협상 목표가 없어요.</p>}
        {now && !stale && <p>{standingOf(now, negotiating)}</p>}
      </div>
      {stale && (!gone || gone.again) && <button type="button" className="btn btn-sec" onClick={() => { top.current!.focus({ preventScroll: true }); onChanged() }}>다시 확인</button>}
      {now && (
        <>
          <dl className="kv">
            {rowsOf(now).map((r) => <Fragment key={r.label}><dt>{r.label}</dt><dd>{r.now}<small>AI 제안: {r.proposed}</small>{r.edited && <small>담당자 수정: {r.edited}</small>}</dd></Fragment>)}
          </dl>
          {now.isFallbackModel && !needsAck(now) && <p className="muted">대체 모델이 제안한 목표예요. 담당자가 내용을 확인했어요.</p>}
          <TargetForm empNo={empNo} path={path} vendor={vendor} now={now} top={top} readOnly={readOnly} negotiating={negotiating} fresh={state === 'done' && sync === 'done'} onChanged={onChanged} onGone={setLost} onSignedOut={onSignedOut} />
          {!!now.basis.length && (
            <section className="panel-part">
              <h3 className="panel-sec">산정 근거</h3>
              <dl className="kv">{basisOf(now).map((b) => <Fragment key={b.label}><dt>{b.label}</dt><dd>{b.value}<small>{b.source}</small></dd></Fragment>)}</dl>
            </section>
          )}
          {!!old.length && (
            <section className="panel-part">
              <details>
                <summary>이전 목표 {old.length}개</summary>
                <ul className="evs">{old.map((t) => <li className="ev" key={t.draftVersionId}><div className="ev-top">v{t.versionNo}{t.approvedAt && <span className="ev-side">{whenOf(t.approvedAt)} 승인</span>}</div><p>{goalOf(t)}</p></li>)}</ul>
              </details>
            </section>
          )}
        </>
      )}
    </Panel>
  )
}
