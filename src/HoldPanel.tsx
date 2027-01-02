import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, ApiError, goneOf, requestIdOf, type Gone, type Me } from './api'
import { momentOf } from './format'
import { applied, applying, heldBy, nameOf, readHolds, type HoldAction, type HoldRecord } from './hold'
import { HoldForm, settle } from './HoldForm'
import { Panel } from './Panel'
import { closedOf, type Closed } from './recommend'

type Props = { me: Me; prNo: string; lineId: string; changes: number; onChanged: () => void; onClose: () => void; onSignedOut: () => void }
type Scope = Pick<HoldAction, 'target' | 'scope'>
type Work = { closed?: string; requestId: string; line?: HoldRecord; whole?: HoldRecord }

// 이 품목과 구매요청 전체의 보류(U-121~U-124). 어느 쪽인지는 기록(U-023)에서 읽음
export function HoldPanel({ me, prNo, lineId, changes, onChanged, onClose, onSignedOut }: Props) {
  const [work, setWork] = useState<Work>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const [asking, setAsking] = useState<HoldAction>() // 사유를 적는 중인 일
  const [said, setSaid] = useState<string>()
  const top = useRef<HTMLDivElement>(null)
  const inside = useRef(false)
  // 초점이 있던 칸이 사라질 수 있을 때 먼저 부름
  const keepFocus = () => { inside.current = !!top.current?.closest('.panel')?.contains(document.activeElement) }
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) top.current!.focus({ preventScroll: true })
    inside.current = false
  })

  useEffect(() => {
    const stop = new AbortController()
    const { signal } = stop
    keepFocus()
    setState('loading')
    const read = async (): Promise<Work> => {
      const [requestId, detail] = await Promise.all([requestIdOf(prNo, signal), api<Closed & { onHold?: boolean }>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}`, { signal })])
      const closed = closedOf(detail)
      if (closed) return { closed, requestId }
      const records = detail.onHold ? await readHolds(requestId, lineId, signal) : []
      const own = [applied.get(lineId), applied.get(requestId)] as const
      const held = { line: heldBy(records, lineId, own[0]), whole: heldBy(records, undefined, own[1]) }
      if (detail.onHold && !held.line && !held.whole && !own.some(Boolean)) throw new ApiError('UNKNOWN', '') // 읽는 사이 바뀜
      return { requestId, ...held }
    }
    read().then(
      (now) => {
        if (signal.aborted) return
        keepFocus()
        if (!now.closed) {
          settle(me.empNo, { target: lineId, scope: 'LINE' }, !!now.line)
          settle(me.empNo, { target: now.requestId, scope: 'PR' }, !!now.whole)
        }
        setWork(now)
        // 이미 바뀐 일은 닫고, 다녀오는 사이 처리하고 있던 일은 이어 보임
        setAsking((old) => old && (applying.has(old.target) || old.type === ((old.scope === 'LINE' ? now.line : now.whole) ? 'RESUME' : 'HOLD')) ? old
          : ([{ target: lineId, scope: 'LINE' }, { target: now.requestId, scope: 'PR' }] as const).flatMap((s) => applying.has(s.target) ? [{ ...s, type: applying.get(s.target)!.type }] : [])[0])
        setGone(undefined)
        setState('done')
      },
      (e: ApiError) => {
        if (signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        keepFocus()
        const gone = goneOf(e, '이 업무를')
        setGone(gone)
        setState('failed')
        if (gone) setWork(undefined)
      },
    )
    return () => stop.abort()
  }, [prNo, lineId, changes, tries])

  const part = (scope: Scope, held: HoldRecord | undefined, blocked?: string) => {
    const type = held ? 'RESUME' : 'HOLD'
    const open = asking?.target === scope.target && (asking.type === type || applying.has(scope.target))
    return (
      <section className="panel-part">
        <h3 className="panel-sec">{nameOf(scope.scope)}</h3>
        {held ? (
          <div>
            <p>보류 중이에요. {held.detail?.reason ? `사유: ${held.detail.reason}` : '사유는 확인할 수 없어요.'}</p>
            <p className="muted">{held.actorKind === 'USER' && held.actor === me.empNo ? me.displayName : held.actor ? `사번 ${held.actor}` : '담당자'} · {momentOf(held.createdAt)}</p>
          </div>
        ) : <p className="muted">{blocked ?? '보류하지 않았어요.'}</p>}
        {open ? <HoldForm key={scope.target} empNo={me.empNo} action={asking} autoFocus onDone={(text) => {
          keepFocus()
          setSaid(text)
          setAsking(undefined)
        }} onChanged={onChanged} onSignedOut={onSignedOut} />
          : (held || !blocked) && <button type="button" className="btn btn-sec" onClick={() => { setSaid(undefined); setAsking({ ...scope, type }) }}>{nameOf(scope.scope)} {held ? '재개하기' : '보류하기'}</button>}
      </section>
    )
  }
  return (
    <Panel title="보류와 재개" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{!work ? prNo : work.closed ? '끝난 업무' : work.line || work.whole ? '보류 중' : '진행 중'}</b>{work && <span>{prNo}</span>}</div>
      <div role="status" className="panel-state">
        {said && !gone && <p>{said}</p>}
        {state === 'loading' && !work && <p className="muted">보류 상태를 확인하고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (work ? '최신 보류 상태를 확인하지 못했어요.' : '보류 상태를 확인하지 못했어요.')}</p>}
        {work?.closed && <p>{work.closed}</p>}
      </div>
      {state === 'failed' && (!gone || gone.again) && <button type="button" className="btn btn-sec" onClick={() => setTries((n) => n + 1)}>다시 확인</button>}
      {work && !work.closed && part({ target: lineId, scope: 'LINE' }, work.line, work.whole && '구매요청 전체가 보류 중이라 이 품목도 멈춰 있어요. 전체를 재개해야 이어져요.')}
      {work && !work.closed && part({ target: work.requestId, scope: 'PR' }, work.whole)}
    </Panel>
  )
}
