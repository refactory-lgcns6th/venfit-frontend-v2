import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { Card } from './Card'
import { EvidencePanel } from './EvidencePanel'
import { excludedOf, judgedOf, shownOf, specOf, stateOf, WORK, type Run, type Vendor } from './recommend'

type Props = {
  lineId: string
  changes: number // 추천이 바뀌었을 수 있을 때마다 늘어남
  panel?: string // 지금 열린 상세 패널. 한 번에 하나만 엶
  onPanel: (key?: string) => void
  onStay: () => void // 누른 뒤 표 아래가 길어져도 표가 밀리지 않게 함
  onSignedOut: () => void
}

// 품목마다 마지막으로 본 추천. 새로 평가하는 동안 다른 대화에 다녀와도 앞 추천을 보여 줌
const seen = new Map<string, Run>()

// U-040
export function RecommendCard({ lineId, changes, panel, onPanel, onStay, onSignedOut }: Props) {
  const [run, setRun] = useState<Run | null>() // 없으면 처음 불러오는 중, null이면 추천 기록이 없음
  const [failed, setFailed] = useState(false)
  const [hidden, setHidden] = useState<Gone>() // 볼 수 없게 된 품목
  const [busy, setBusy] = useState(false) // 눌러서 다시 읽는 중. 저절로 읽을 때 버튼을 끄면 초점을 잃음
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement>(null) // 패널을 닫으면 돌아갈 버튼
  const inside = useRef(false) // 다시 읽은 결과나 실패를 그리기 전에 초점이 카드 안에 있었음

  useEffect(() => {
    const stop = new AbortController()
    api<{ runs: Run[] }>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/recommendation`, { signal: stop.signal }).then(
      ({ runs }) => {
        setRun((now) => shownOf(runs, now ?? seen.get(lineId)))
        setFailed(false)
        setHidden(undefined)
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = goneOf(e, '이 업무를')
        setHidden(gone)
        setFailed(!gone)
        if (!gone) return
        setRun(undefined)
        seen.delete(lineId)
      },
    ).then(() => {
      if (stop.signal.aborted) return
      inside.current = !!box.current?.contains(document.activeElement) || !!document.activeElement?.closest('.panel')
      setBusy(false)
    })
    return () => stop.abort()
  }, [lineId, changes, tries])
  useEffect(() => { if (run?.status === 'DONE') seen.set(lineId, run) }, [run])
  // 초점이 있던 버튼이 사라졌으면 카드로 옮김
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) box.current!.focus({ preventScroll: true })
    inside.current = false
  })

  const vendors = run?.vendors ?? []
  const keyOf = (v: Vendor) => `evidence-${v.vendorId}`
  const shown = vendors.find((v) => keyOf(v) === panel)
  useEffect(() => { if (panel?.startsWith('evidence-') && !shown) onPanel() }, [panel, shown]) // 업체가 표에서 빠졌다 돌아와도 패널이 저절로 열려 쓰던 글을 끊지 않게 함
  const state = run === undefined ? undefined : stateOf(run ?? undefined)
  const excluded = run && excludedOf(run)
  const next = run?.next && (run.next.stopped ? `${WORK[run.next.by].halted} 앞에서 추천한 결과를 보여 드려요.` : `${WORK[run.next.by].running} 지금 추천 결과는 그대로 있어요.`)
  const notes = [
    run?.isFallbackModel && vendors.length > 0 && '대체 모델이 만든 결과예요. 추천 이유를 한 번 더 확인해 주세요.',
    excluded && `제외한 업체: ${excluded}`,
    run?.status === 'DONE' && vendors.length > 0 && !run.hasMore && '같은 조건에서 더 추천할 업체는 없어요.',
  ].filter((note) => note)
  return (
    <Card title={vendors.length ? `추천 업체 ${vendors.length}곳` : '추천 업체'} box={box} linked={!!shown}>
      <div role="status" className="card-body">
        {hidden && <p className="err">{hidden.text}</p>}
        {run === undefined && !failed && !hidden && <p className="muted">추천 결과를 불러오고 있어요.</p>}
        {failed && <p className="err">{run === undefined ? '추천 결과를 불러오지 못했어요.' : '최신 추천 결과를 불러오지 못했어요.'}</p>}
        {state && <p>{state.text}</p>}
        {next && <p>{next}</p>}
      </div>
      {vendors.length > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th>스펙</th><th>조건</th><th>추천 이유</th><th><span className="sr">근거</span></th></tr></thead>
            <tbody>
              {vendors.map((v) => {
                const [spec, judged] = [specOf(v), judgedOf(v)]
                return (
                  <tr key={v.vendorId} className={`click${v === shown ? ' on' : ''}`} onClick={(e) => { opener.current = e.currentTarget.querySelector('.link'); onPanel(keyOf(v)) }}>
                    <th scope="row" className="vname">{v.rank !== null && <span className="rank">{v.rank}순위</span>}<b>{v.vendorName ?? '업체명 없음'}</b><span>{v.isExistingSupplier ? '기존 거래처' : '신규 업체'}{v.erpTradingStatus === 'UNREGISTERED' && ' · ERP 미등록'}</span></th>
                    <td><span className={`v ${spec.tone}`}>{spec.text}</span>{spec.sub && <span className="sub">{spec.sub}</span>}</td>
                    <td>{judged.text}{judged.sub && <span className="sub">{judged.sub}</span>}</td>
                    <td className="why">{v.reason}</td>
                    <td><button type="button" className="link" aria-pressed={v === shown} aria-label={`${v.vendorName ?? '업체명 없음'} 근거 보기`}>근거</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {run && shown && <EvidencePanel key={shown.vendorId} lineId={lineId} run={run} vendor={shown} onGone={() => setTries((n) => n + 1)} onClose={() => { onPanel(); opener.current?.focus({ preventScroll: true }) }} onSignedOut={onSignedOut} />}
      {notes.length > 0 && <div className="card-note">{notes.map((note) => <p key={note as string}>{note}</p>)}</div>}
      {(hidden ? hidden.again : failed || state?.wait || run?.next?.stopped === false) && (
        <div className="card-foot"><button type="button" className="btn btn-sec" disabled={busy} onClick={() => { onStay(); setBusy(true); setTries((n) => n + 1); box.current!.focus({ preventScroll: true }) }}>다시 확인</button></div>
      )}
    </Card>
  )
}
