import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, ApiError, goneOf, requestIdOf, type Gone, type Me } from './api'
import { momentOf } from './format'
import { busy, heldBy, holdChanges, jobOf, lastJob, nameOf, ownRecord, readHolds, settleHold, watchHolds, type HoldAction, type HoldRecord, type HoldTarget } from './hold'
import { HoldForm, HoldStatus } from './HoldForm'
import { Panel } from './Panel'
import { closedOf, type Closed } from './recommend'

type Props = { me: Pick<Me, 'empNo' | 'displayName'>; prNo: string; lineId: string; itemName?: string /* 대화 밖에서 열 때 */; changes: number; onClose: () => void; onSignedOut: () => void }
type Work = { closed?: string; requestId: string; records: HoldRecord[]; held?: [line: boolean, whole: boolean] }

// 이 품목과 구매요청 전체의 보류(U-121~U-124). 어느 쪽인지는 기록(U-023)에서 읽음
export function HoldPanel({ me, prNo, lineId, itemName, changes, onClose, onSignedOut }: Props) {
  const [work, setWork] = useState<Work>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const [asking, setAsking] = useState<Partial<Record<HoldTarget['scope'], HoldAction['type']>>>({}) // 사유를 적는 중인 일
  useSyncExternalStore(watchHolds, holdChanges)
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
      if (closed) return { closed, requestId, records: [] }
      const line = { target: lineId, scope: 'LINE' } as const, whole = { target: requestId, scope: 'PR' } as const
      // 이 탭에서 처리했으면 그 뒤에 다른 곳에서 바꿨는지도 기록에서 봄
      const own = [ownRecord(line), ownRecord(whole)] as const
      const unknown = [line, whole].some((s) => (['HOLD', 'RESUME'] as const).some((type) => jobOf({ ...s, type })?.state === 'unsure'))
      const records = detail.onHold || unknown || own.some(Boolean) ? await readHolds(requestId, lineId, signal) : []
      const held = [!!heldBy(records, lineId, own[0]), !!heldBy(records, undefined, own[1])] as [boolean, boolean]
      if (detail.onHold && !held.some(Boolean) && !own.some(Boolean)) throw new ApiError('UNKNOWN', '') // 읽는 사이 바뀜
      return { requestId, records, held }
    }
    read().then(
      (now) => {
        if (signal.aborted) return
        keepFocus()
        setWork(now)
        setGone(undefined)
        setState('done')
        if (!now.held) return
        settleHold(me.empNo, { target: lineId, scope: 'LINE' }, now.held[0], now.records)
        settleHold(me.empNo, { target: now.requestId, scope: 'PR' }, now.held[1], now.records)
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

  const line: HoldTarget = { target: lineId, scope: 'LINE' }
  const whole: HoldTarget | undefined = work && { target: work.requestId, scope: 'PR' }
  const lineHeld = work && heldBy(work.records, lineId, ownRecord(line))
  const wholeHeld = work && heldBy(work.records, undefined, ownRecord(whole!))
  useEffect(() => { for (const job of work && !work.closed ? [lastJob(line), lastJob(whole!)] : []) if (job && ['done', 'failed'].includes(job.state)) job.shown = true })

  // 적던 칸이 사라졌으면 닫은 것으로 봄. 남겨 두면 다시 나올 때 채팅을 쓰던 초점을 가져감. 적던 사유는 남아 있음
  useEffect(() => {
    const keep = (type: HoldAction['type'] | undefined, held: unknown) => work && !work.closed && type === (held ? 'RESUME' : 'HOLD') ? type : undefined
    setAsking((all) => ({ LINE: keep(all.LINE, lineHeld), PR: keep(all.PR, wholeHeld) }))
  }, [work, !!lineHeld, !!wholeHeld])

  const part = (s: HoldTarget, held: HoldRecord | undefined, blocked?: string) => {
    const type = held ? 'RESUME' : 'HOLD'
    const last = lastJob(s)
    const lastType = jobOf({ ...s, type: 'HOLD' }) === last ? 'HOLD' : 'RESUME'
    // 그 뒤에 다른 곳에서 바뀌었으면 지난 결과를 보이지 않음. 방금 누른 것이 앞서 보낸 일이었으면 그렇다고 알림
    const turned = !!last?.record && (lastType === 'HOLD') !== !!held
    const job = !turned ? last : last.late ? { ...last, text: `앞서 보낸 ${lastType === 'HOLD' ? '보류' : '재개'}는 처리됐지만 그 뒤에 ${held ? '보류' : '재개'}됐어요.` } : undefined
    const mine = jobOf({ ...s, type })
    const open = asking[s.scope] === type || mine?.state === 'saving' || mine?.state === 'unsure' || (mine?.state === 'failed' && !mine.seen)
    return (
      <section className="panel-part" tabIndex={-1} aria-label={nameOf(s.scope)}>
        <h3 className="panel-sec">{nameOf(s.scope)}</h3>
        {held ? (
          <div>
            <p>보류 중이에요. {held.detail?.reason ? `사유: ${held.detail.reason}` : '사유는 확인할 수 없어요.'}</p>
            <p className="muted">{held.actorKind === 'USER' && held.actor === me.empNo ? me.displayName : held.actor ? `사번 ${held.actor}` : '담당자'} · {momentOf(held.createdAt)}</p>
          </div>
        ) : <p className="muted">{blocked ?? '보류하지 않았어요.'}</p>}
        <HoldStatus job={job} type={lastType} />
        {open ? <HoldForm key={type} empNo={me.empNo} action={{ ...s, type }} autoFocus={asking[s.scope] === type} onPress={() => {
          (document.activeElement?.closest('.panel-part') as HTMLElement | null)?.focus({ preventScroll: true })
          setAsking((all) => ({ ...all, [s.scope]: undefined }))
        }} onSignedOut={onSignedOut} />
          : (held || !blocked) && !busy(s) && <button type="button" className="btn btn-sec" onClick={() => setAsking((all) => ({ ...all, [s.scope]: type }))}>{nameOf(s.scope)} {held ? '재개하기' : '보류하기'}</button>}
      </section>
    )
  }
  return (
    <Panel title="보류와 재개" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}><b>{!work ? prNo : work.closed ? '끝난 업무' : lineHeld || wholeHeld ? '보류 중' : '진행 중'}</b>{(work || itemName) && <span>{[prNo, itemName].filter(Boolean).join(' · ')}</span>}</div>
      <div role="status" className="panel-state">
        {state === 'loading' && !work && <p className="muted">보류 상태를 확인하고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (work ? '최신 보류 상태를 확인하지 못했어요.' : '보류 상태를 확인하지 못했어요.')}</p>}
        {work?.closed && <p>{work.closed}</p>}
      </div>
      {state === 'failed' && (!gone || gone.again) && <button type="button" className="btn btn-sec" onClick={() => setTries((n) => n + 1)}>다시 확인</button>}
      {work && !work.closed && part(line, lineHeld, wholeHeld && '구매요청 전체가 보류 중이라 이 품목도 멈춰 있어요. 전체를 재개해야 이어져요.')}
      {work && !work.closed && part(whole!, wholeHeld)}
    </Panel>
  )
}
