import { useEffect, useRef, useState } from 'react'
import { api, goneOf, requestIdOf, type ApiError, type Gone } from './api'
import { Panel } from './Panel'
import { usageOf, type Usage } from './usage'

type Props = { prNo: string; lineId: string; changes: number; onClose: () => void; onSignedOut: () => void }

// U-112. 구매요청 전체에서 쓴 AI 사용량과 한도
export function UsagePanel({ prNo, lineId, changes, onClose, onSignedOut }: Props) {
  const [usage, setUsage] = useState<Usage>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const top = useRef<HTMLDivElement>(null)
  const again = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    if (document.activeElement === again.current) top.current!.focus({ preventScroll: true }) // 다시 조회하는 동안 버튼이 사라짐
    setState('loading')
    requestIdOf(prNo, signal).then((request) => api<Usage>('GET', `/purchase-requests/${encodeURIComponent(request)}/usage`, { signal })).then(
      (data) => {
        setUsage(data)
        setGone(undefined)
        setState('done')
      },
      (e: ApiError) => {
        if (signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = goneOf(e, 'AI 사용량을')
        setGone(gone)
        setState('failed')
        if (gone) setUsage(undefined)
      },
    )
    return () => stop.abort()
  }, [prNo, changes, tries]) // 답변을 받으면 사용량이 늘었을 수 있음

  const { stop, total, searched, models } = usage ? usageOf(usage, lineId) : {}
  return (
    <Panel title="AI 사용량" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{total ?? prNo}</b>{total && <span>{prNo}의 모든 품목을 더한 비용</span>}</div>
      <div role="status" className="panel-state">
        {state === 'loading' && !usage && <p className="muted">AI 사용량을 불러오고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (usage ? '최신 AI 사용량을 불러오지 못했어요.' : 'AI 사용량을 불러오지 못했어요.')}</p>}
        {stop && <p className="err">{stop}</p>}
        {models?.length === 0 && <p className="muted">아직 AI를 쓰지 않았어요.</p>}
      </div>
      {state === 'failed' && (!gone || gone.again) && <button type="button" className="btn btn-sec" ref={again} onClick={() => setTries((n) => n + 1)}>다시 확인</button>}
      {searched && <dl className="kv"><dt>추가 조사</dt><dd>{searched}<small>이 품목의 업체 정보를 더 찾은 횟수</small></dd></dl>}
      {models?.map((m) => (
        <section className="panel-part" key={m.id}>
          <h3 className="panel-sec">{m.id}</h3>
          {m.reached && <p>{m.reached}</p>}
          <dl className="kv">
            <dt>호출</dt><dd>{m.calls}</dd>
            <dt>토큰</dt><dd>{m.tokens}<small>{m.split}</small></dd>
            <dt>비용</dt><dd>{m.cost}</dd>
          </dl>
        </section>
      ))}
    </Panel>
  )
}
