import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { whenOf } from './format'
import { basisOf, goalOf, mailOf, needsAck, olderOf, rowsOf, standingOf, type Sync, type Target, type Targets, type Vendor } from './nego'
import type { Mailing } from './NegotiationCard'
import { Panel } from './Panel'
import { TargetForm } from './TargetForm'
import { changing } from './useQuoteSave'

type Props = {
  empNo: string
  vendor: Vendor
  sync: Sync
  readOnly: boolean
  changes: number // 협상 목표가 바뀌었을 수 있을 때마다 늘어남
  mailing: Mailing
  onChanged: () => void
  onClose: () => void
  onSignedOut: () => void
}

// 한 업체의 협상 목표(U-136)
export function TargetPanel({ empNo, vendor, sync, readOnly, changes, mailing, onChanged, onClose, onSignedOut }: Props) {
  const path = `/rfq-vendors/${encodeURIComponent(vendor.rfqVendorId)}/negotiation-targets`
  const [versions, setVersions] = useState<Target[]>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [lost, setLost] = useState<string>() // 바꾸다가 볼 수 없게 된 까닭
  const top = useRef<HTMLDivElement>(null)
  const mailBox = useRef<HTMLElement>(null)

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
  const fresh = state === 'done' && sync === 'done'
  const note = mailing.of === vendor.rfqVendorId ? mailing.note : undefined
  const changed = !!mailing.target && mailing.of === vendor.rfqVendorId && fresh && !!now && now.draftVersionId !== mailing.target
  useEffect(() => { if (changed) mailing.leave() }, [changed]) // 다른 곳에서 목표를 고쳤을 수도 있음
  const mail = mailOf(vendor.mail)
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
          <TargetForm empNo={empNo} path={path} vendor={vendor} now={now} top={top} readOnly={readOnly} negotiating={negotiating} fresh={fresh} onChanged={() => {
            if (mailing.of === vendor.rfqVendorId) mailing.forget()
            onChanged()
          }} onGone={setLost} onSignedOut={onSignedOut} />
          {negotiating && !readOnly && (now.status === 'DONE' || note) && (
            <section className="panel-part" ref={mailBox} tabIndex={-1} aria-label="협상 메일">
              <h3 className="panel-sec">협상 메일</h3>
              <div role="status">{note ? <p className={note.error ? 'err' : undefined}>{note.text}</p> : mail.text && <p>{mail.text}</p>}</div>
              {note?.again && <button type="button" className="btn btn-sec" aria-label="협상 메일 초안 다시 확인" onClick={() => { mailBox.current!.focus({ preventScroll: true }); mailing.recheck() }}>다시 확인</button>}
              {/* 접수됐는지 모르면 다시 확인만 하게 함 */}
              {now.status === 'DONE' && mail.make && !note?.again && mailing.writing !== vendor.rfqVendorId && <button type="button" className="btn btn-pri" disabled={!!mailing.writing} aria-disabled={!fresh} onClick={() => {
                if (!fresh) return
                mailBox.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
                mailing.start(vendor.rfqVendorId, now.draftVersionId)
              }}>{mail.make}</button>}
              {!!mailing.writing && mailing.writing !== vendor.rfqVendorId && <p className="muted">다른 업체의 협상 메일 초안을 쓰고 있어요. 끝나면 만들 수 있어요.</p>}
            </section>
          )}
          {!!now.basis.length && (
            <section className="panel-part">
              <h3 className="panel-sec">산정 근거</h3>
              <dl className="kv">{basisOf(now).map((b) => <Fragment key={b.label}><dt>{b.label}</dt><dd>{b.value}<small>{b.source}</small></dd></Fragment>)}</dl>
            </section>
          )}
          {!!old.length && (
            <section className="panel-part">
              {/* 협상을 다시 시작하면 번호가 1부터 다시 매겨져 번호는 보이지 않음 */}
              <details>
                <summary>이전 목표 {old.length}개</summary>
                <ul className="evs">{old.map((t) => <li className="ev" key={t.draftVersionId}><div className="ev-top">{t.approvedAt ? `${whenOf(t.approvedAt)} 승인` : '승인하지 않음'}</div><p>{goalOf(t)}</p></li>)}</ul>
              </details>
            </section>
          )}
        </>
      )}
    </Panel>
  )
}
