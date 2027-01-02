import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { Card } from './Card'
import { CompareCard } from './CompareCard'
import { ConditionSection } from './ConditionSection'
import { EvidencePanel } from './EvidencePanel'
import { broken, choosable, closedOf, DIG, DIG_LIMIT, DIG_NOTE, diggable, digRefusedOf, excludedOf, findingOf, judgedOf, needsAck, refusedOf, renewed, RERUN, rerunnable, rerunRefusedOf, shownOf, specOf, stateOf, usedUp, WORK, type Run, type Vendor } from './recommend'
import { linking } from './LinkForm'
import { NoticeCard, noticeKey } from './NoticeCard'
import type { Aim } from './notifications'
import { marks } from './ReplyPanel'
import { askRefusedOf, jobOf, negoRefusedOf, noticesOf, rejectedOf, repliedTo, seenIn, underway, written, type Ask, type Rfq } from './rfq'
import { RfqCard } from './RfqCard'
import { forget, RfqForm } from './RfqForm'
import { RunCompare } from './RunCompare'
import { running as selecting } from './select'
import type { LineStage } from './stages'
import { running as transferring } from './TransferCard'
import { changing } from './useQuoteSave'
import { useTask, type Stuck } from './useTask'

type Props = {
  empNo: string
  lineId: string
  changes: number // 추천이 바뀌었을 수 있을 때마다 늘어남
  readOnly: boolean
  aim?: Aim // 알림이 가리키는 견적
  panel?: string // 지금 열린 상세 패널. 한 번에 하나만 엶
  onPanel: (key?: string) => void
  onStay: () => void // 누른 뒤 표 아래가 길어져도 표가 밀리지 않게 함
  onLine: (read: LineStage | ApiError) => void // 품목의 진행 단계를 읽었거나 읽지 못함
  onSignedOut: () => void
}

type Pending = { vendorId?: number; on?: boolean } // 재확인을 저장하는 중이면 업체가 없음
type Target = { vendorId: number; vendorName: string | null; evalCandidateId?: string } // 평가 번호는 고를 때만 필요함

const nameOf = (v: Target) => v.vendorName ?? '업체명 없음'

// 품목마다 차례로 저장함. 다른 대화에 다녀와도 남은 저장이 끝난 뒤 조회하도록 카드 밖에 둠
const queues = new Map<string, Promise<void>>()
const removed = new Set<string>() // 대상에서 뺀 업체의 닫힌 초안. 늦은 조회에 다시 나오지 않게 함
// 품목마다 마지막으로 본 추천. 새로 평가하는 동안 다른 대화에 다녀와도 앞 추천을 보여 줌
const seen = new Map<string, Run>()

// U-040
export function RecommendCard({ empNo, lineId, changes, readOnly, aim, panel, onPanel, onStay, onLine, onSignedOut }: Props) {
  const [run, setRun] = useState<Run | null>() // 없으면 처음 불러오는 중, null이면 추천 기록이 없음
  const [prior, setPrior] = useState<Run>() // 다시 평가하기 전의 추천
  const [failed, setFailed] = useState(false)
  const [hidden, setHidden] = useState<Gone>() // 볼 수 없게 된 품목
  const [busy, setBusy] = useState(false) // 눌러서 다시 읽는 중. 저절로 읽을 때 버튼을 끄면 초점을 잃음
  const [tries, setTries] = useState(0)
  const [selected, setSelected] = useState<number[]>([])
  const [pending, setPending] = useState<Pending[]>([]) // 아직 저장하지 못한 것. 누른 순서대로임
  const [refused, setRefused] = useState<string[]>([])
  const [rfq, setRfq] = useState<Rfq | null>() // 없으면 아직 조회하지 못함, null이면 만든 견적요청이 없음
  const [rfqFailed, setRfqFailed] = useState(false)
  const [reading, setReading] = useState(true) // 저절로 읽는 동안에도 켜짐
  const [holding, setHolding] = useState<{ on: boolean }>() // 담당자가 보류한 품목인지. 읽을 때마다 새 값
  const held = holding?.on
  const [drafted, setDrafted] = useState<{ vendorIds: number[]; seen?: true }>() // 방금 초안을 만든 업체. 그 뒤의 상태를 읽었으면 seen
  const [found, setFound] = useState<{ evalRunId: string; before: number }>() // 방금 끝난 추가 후보 찾기
  const [asked, setAsked] = useState<Ask>() // 방금 재문의 초안을 만든 업체
  const [mailed, setMailed] = useState<Ask>() // 방금 협상 메일 초안을 만든 업체
  const [fresh, setFresh] = useState<string>() // 방금 끝까지 한 일. 근거 조사나 재추천
  const [comparing, setComparing] = useState(0) // 견적 비교를 누른 횟수. 누를 때마다 새로 계산함
  const [reason, setReason] = useState('') // 최종 검토를 먼저 진행하는 이유. 견적 비교를 다시 눌러도 남음
  const formId = useId()
  const [closed, setClosed] = useState<string>() // ERP에서 삭제돼 끝난 품목의 사유와 시각
  const edits = useRef(0) // 고르거나 재확인하기 전에 시작한 조회가 옛 값으로 되돌리지 않게 함
  const box = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement>(null) // 패널을 닫으면 돌아갈 버튼
  const inside = useRef(false) // 다시 읽은 결과나 실패를 그리기 전에 초점이 카드 안에 있었음
  const path = `/purchase-request-lines/${encodeURIComponent(lineId)}`

  useEffect(() => {
    const stop = new AbortController()
    let before = 0
    setReading(true)
    const look = () => { inside.current = !!box.current?.contains(document.activeElement) || !!document.activeElement?.closest('.panel, .cards') }
    const ready = Promise.resolve(queues.get(lineId))
    const shown = ready.then(() => {
      before = edits.current
      return api<{ runs: Run[]; selectedVendorIds: number[] }>('GET', `${path}/recommendation`, { signal: stop.signal })
    }).then(
      ({ runs, selectedVendorIds }) => {
        const stale = edits.current !== before // 읽는 사이 저장한 것이 있음
        setRun((now) => {
          const next = shownOf(runs, now ?? seen.get(lineId))
          return stale && next && next.evalRunId === now?.evalRunId ? { ...next, fallbackAckAt: next.fallbackAckAt ?? now.fallbackAckAt } : next // 그 밖에는 서버가 확인을 되돌린 것도 따름
        })
        setPrior(runs[0] && renewed(runs[0]) ? runs[1] : undefined)
        if (!stale) setSelected(selectedVendorIds)
        setFailed(false)
        setHidden(undefined)
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = goneOf(e, '이 업무를')
        setHidden(gone)
        if (gone) setComparing(0) // 표가 돌아왔을 때 저절로 열려 초점을 빼앗지 않게 함
        setFailed(!gone)
        if (!gone) return
        setRun(undefined)
        setRfq(undefined)
        seen.delete(lineId)
      },
    ).then(() => {
      if (stop.signal.aborted) return
      look()
      setBusy(false)
    })
    // U-022. 추천과 따로 늦거나 실패해도 표는 볼 수 있게 함
    const line = ready.then(() => api<LineStage & { rfq: Rfq | null }>('GET', path, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]) })).then(
      ({ rfq, onHold = false, ...line }) => {
        look()
        onLine({ onHold, ...line })
        setClosed(closedOf(line))
        setHolding({ on: onHold && !line.closedReason })
        setRfq(rfq)
        for (const { rfqVendorId: id } of rfq?.vendors ?? []) void marks.get(id)?.then((e) => { if (!e && !stop.signal.aborted) setRfq((now) => repliedTo(now, id)) }) // 늦은 조회가 표시를 되돌리지 않게 함
        setRfqFailed(false)
        setAsked((a) => a && seenIn(rfq, 'ask', a))
        setMailed((a) => a && seenIn(rfq, 'nego', a))
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        look()
        onLine(e)
        setRfqFailed(true)
      },
    ).then(() => { if (!stop.signal.aborted) {
      setDrafted((d) => d && { ...d, seen: true })
      setAsked((a) => a && { ...a, seen: true })
      setMailed((a) => a && { ...a, seen: true })
    } })
    void Promise.all([shown, line]).then(() => { if (!stop.signal.aborted) setReading(false) })
    return () => stop.abort()
  }, [lineId, changes, tries])
  useEffect(() => { if (run?.status === 'DONE') seen.set(lineId, run) }, [run])
  // 초점이 있던 버튼이 사라졌으면 카드로 옮김
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) box.current!.focus({ preventScroll: true })
    inside.current = false
  })

  // 저장하는 동안 누른 것도 버리지 않고 차례로 저장함
  const save = (what: Pending, name: string, work: (signal: AbortSignal) => Promise<void>) => {
    onStay()
    edits.current++
    if (!pending.length) setRefused([])
    setPending((p) => [...p, what])
    queues.set(lineId, Promise.resolve(queues.get(lineId)).then(async () => {
      try {
        await work(AbortSignal.timeout(10_000))
      } catch (e) {
        if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
        setRefused((r) => [...r, name + refusedOf(e as ApiError)])
        if (['LINE_CLOSED', 'NOT_FOUND'].includes((e as ApiError).code) && box.current?.contains(document.activeElement)) box.current.focus({ preventScroll: true }) // 곧 고르는 칸이 사라짐
        setTries((n) => n + 1) // 응답만 못 받았을 수 있어 저장된 값을 다시 읽음
      } finally {
        edits.current++
        setPending((p) => p.slice(1))
      }
    }))
  }

  // U-046
  const choose = (v: Target, on: boolean, draftId?: string) => save({ vendorId: v.vendorId, on }, `${nameOf(v)}: `, async (signal) => {
    const { selectedVendorIds } = await api<{ selectedVendorIds: number[] }>('POST', `${path}/rfq-target-choices`, { body: { vendorId: v.vendorId, action: on ? 'SELECTED' : 'REMOVED', evalCandidateId: v.evalCandidateId }, signal })
    setSelected(selectedVendorIds)
    if (draftId) { // 초안도 함께 닫힘
      removed.add(draftId)
      reload()
    }
    if (on && !selectedVendorIds.includes(v.vendorId)) { // 선택 목록에는 초안을 만들기 전인 업체만 옴
      setRefused((r) => [...r, `${nameOf(v)}: 이미 견적요청 초안이 있는 업체예요.`])
      setTries((n) => n + 1) // 그 업체의 상태를 표에 보임
    }
  })

  // U-141
  const acknowledge = ({ evalRunId }: Run) => save({}, '', async (signal) => {
    const { fallbackAckAt } = await api<{ fallbackAckAt: string }>('POST', `/eval-runs/${encodeURIComponent(evalRunId)}/fallback-review/acknowledge`, { body: {}, signal })
    setRun((now) => now?.evalRunId === evalRunId ? { ...now, fallbackAckAt } : now)
  })

  const isHeld = async () => {
    const { onHold, closedReason } = await api<{ onHold?: boolean; closedReason?: string }>('GET', path, { signal: AbortSignal.timeout(10_000) })
    return !!onHold && !closedReason
  }
  const reload = () => {
    setReading(true) // 다시 읽기 전에 결과를 말하지 않음
    setTries((n) => n + 1)
  }
  useEffect(() => { // 다녀오는 사이 끝난 회신 연결과 견적 값, 선정과 전송을 반영함
    for (const { done } of linking.values()) void done.then(reload)
    for (const done of changing.values()) void done.then(reload)
    void selecting.get(lineId)?.then(reload)
    void transferring.get(lineId)?.done.then(reload)
  }, [])
  // U-050
  const draft = useTask<number[]>(`${path}/rfqs`, {
    unsure: '초안을 다 만들었는지 확인하지 못했어요.',
    halted: '초안을 끝까지 만들지 못했어요. 업체별 상태를 확인해 주세요.',
    refusedOf: rejectedOf,
    onEnd: (vendorIds) => {
      if (vendorIds) forget(lineId)
      setDrafted(vendorIds && { vendorIds })
      reload()
    },
    onSignedOut, isHeld,
    hasResult: async (vendorIds) => written((await api<{ rfq: Rfq | null }>('GET', path, { signal: AbortSignal.timeout(10_000) })).rfq, 'RFQ_MAIL', vendorIds),
  })
  // U-043
  const more = useTask<{ evalRunId: string; before: number }>(`${path}/recommendation/next-page`, {
    unsure: '추가 후보를 다 찾았는지 확인하지 못했어요.',
    halted: '추가 후보 찾기가 중간에 멈췄어요. 지금까지 추천한 업체는 그대로예요.',
    refusedOf: findingOf,
    onEnd: (done) => { setFound(done); reload() },
    onSignedOut, isHeld,
    early: true, // 접수할 때 다음 업체가 정해짐
    hasResult: async ({ evalRunId, before }) => {
      const { runs } = await api<{ runs: Run[] }>('GET', `${path}/recommendation`, { signal: AbortSignal.timeout(10_000) })
      const now = runs.find((r) => r.evalRunId === evalRunId)
      return !now || !now.hasMore || now.vendors.length > before
    },
  })
  // U-045
  const dig = useTask<true>(`${path}/evidence-requests`, {
    unsure: '조사를 마쳤는지 확인하지 못했어요.',
    halted: WORK[DIG].halted,
    refusedOf: digRefusedOf,
    onEnd: (done) => { setFresh(done && DIG); reload() },
    onSignedOut, isHeld,
  })
  // U-044
  const rerunPath = `${path}/recommendation/rerun`
  const rerun = useTask<true>(rerunPath, {
    unsure: '다시 추천했는지 확인하지 못했어요.',
    halted: WORK[RERUN].halted,
    refusedOf: rerunRefusedOf,
    onEnd: (done) => { setFresh(done && RERUN); reload() },
    onSignedOut, isHeld,
  })
  // U-074
  const reinquiry = useTask<Ask>(`${path}/reinquiries`, {
    unsure: '재문의 메일 초안을 다 썼는지 확인하지 못했어요.',
    halted: '재문의 메일 초안을 끝까지 쓰지 못했어요. 다시 만들어 주세요.',
    refusedOf: askRefusedOf,
    onEnd: (done) => { setAsked(done); reload() },
    onSignedOut, isHeld,
    hasResult: async ({ rfqVendorId }) => written((await api<{ rfq: Rfq | null }>('GET', path, { signal: AbortSignal.timeout(10_000) })).rfq, 'REINQUIRY_MAIL', [rfqVendorId]),
  })
  // U-078. 승인한 목표마다 접수하는 경로가 다름
  const nego = useTask<Ask>(`${path}/negotiation-mails`, {
    unsure: '협상 메일 초안을 다 썼는지 확인하지 못했어요.',
    halted: '협상 메일 초안을 끝까지 쓰지 못했어요. 다시 만들어 주세요.',
    refusedOf: negoRefusedOf,
    onEnd: (done) => { setMailed(done); reload() },
    onSignedOut, isHeld,
    hasResult: async ({ rfqVendorId }) => written((await api<{ rfq: Rfq | null }>('GET', path, { signal: AbortSignal.timeout(10_000) })).rfq, 'NEGOTIATION_MAIL', [rfqVendorId]),
  })
  const tasks = [draft, more, dig, rerun, reinquiry, nego]
  const paused = tasks.some((t) => t.stuck?.paused)
  useEffect(() => { if (paused) reload() }, [paused]) // 다른 곳에서 보류했으면 아직 모름
  useEffect(() => { for (const t of tasks) if (t.stuck?.taken || (t.stuck?.paused && holding?.on === false)) t.recheck() }, [holding]) // 재개했거나, 이어받은 작업의 결과가 표에 나왔을 수 있음
  const begin = () => {
    onStay()
    box.current!.focus({ preventScroll: true }) // 누른 버튼이 사라짐
  }
  const findMore = ({ evalRunId, vendors }: Run) => {
    begin()
    setFound(undefined)
    setFresh(undefined)
    if (dig.stuck?.text !== DIG_LIMIT) dig.recheck() // 앞서 거절된 안내를 지움. 조사 횟수는 돌아오지 않음
    rerun.recheck()
    more.start({ evalRunId }, { evalRunId, before: vendors.length })
  }
  const digMore = (targets: { vendorId: number; metaCodes: string[] }[]) => {
    begin()
    setFound(undefined)
    setFresh(undefined)
    more.recheck() // 앞서 실패한 안내를 지움
    rerun.recheck()
    dig.start({ targets }, true)
  }
  const recommendAgain = (body: unknown) => {
    begin()
    setFound(undefined)
    setFresh(undefined)
    more.recheck()
    if (dig.stuck?.text !== DIG_LIMIT) dig.recheck() // 다시 추천해도 조사 횟수는 돌아오지 않음
    rerun.start(body, true)
  }
  const recheck = () => {
    begin()
    setFound(undefined)
    setFresh(undefined)
    setBusy(true)
    setDrafted(undefined) // 다시 읽은 뒤에는 서버가 알려 준 상태를 따름
    for (const t of tasks) t.recheck()
    setTries((n) => n + 1)
  }

  const vendors = run?.vendors ?? []
  const keyOf = (v: Vendor) => `evidence-${v.vendorId}`
  const shown = vendors.find((v) => keyOf(v) === panel)
  useEffect(() => { if (panel?.startsWith('evidence-') && !shown) onPanel() }, [panel, shown]) // 업체가 표에서 빠졌다 돌아와도 패널이 저절로 열려 쓰던 글을 끊지 않게 함
  const asking = dig.task ?? rerun.task // 이 화면에서 요청해 확인하는 중
  const outcome = run === undefined ? undefined : stateOf(run ?? undefined, held)
  const state = (closed && outcome?.wait) || (asking && run && broken(run)) ? undefined : outcome // 끝난 업무에는 더 기다릴 추천이 없고, 다시 요청하면 앞 실패는 알리지 않음
  const sent = underway(rfq).filter((v) => !(v.draftId && removed.has(v.draftId)) && !pending.some((p) => p.vendorId === v.vendorId && p.on === false)) // 빼는 동안에는 메일을 보낼 수 없게 가림
  const notices = closed ? noticesOf(rfq) : []
  const noticeGone = !!panel?.startsWith('notice-') && !notices.some((v) => noticeKey(v.draftId) === panel)
  useEffect(() => { if (noticeGone) onPanel() }, [noticeGone])
  const pickable = !!run && choosable(run) && !readOnly && !closed
  const jobs = [
    { ...jobOf({ ...reinquiry, made: asked, held: !!held, unread: rfqFailed }, closed ? [] : sent, '재문의'), recheck: () => { onStay(); reinquiry.recheck(); reload() } },
    { ...jobOf({ ...nego, made: mailed, held: !!held, unread: rfqFailed }, closed ? [] : sent, '협상'), recheck: () => { onStay(); nego.recheck(); reload() } },
  ]
  // 목표나 협상이 바뀌면 앞 초안의 안내를 지움
  const forgetNego = () => {
    setMailed(undefined)
    if (!nego.task) nego.recheck()
  }
  // 앞 목표로 쓰던 초안은 기다리지 않음. 나와도 보낼 수 없음
  const leaveNego = () => {
    setMailed(undefined)
    nego.drop()
  }
  const overId = (nego.task?.about ?? mailed ?? nego.stuck?.about)?.rfqVendorId
  useEffect(() => { if (overId && rfq && !reading && !rfqFailed && !sent.some((v) => v.rfqVendorId === overId && v.negotiating)) leaveNego() }, [reading]) // 협상을 다시 시작했을 때 옛 안내가 나오지 않게 함
  const removable = !!run && !readOnly && !closed && !outcome?.wait // 추천할 업체가 없어도 앞서 고른 업체는 뺄 수 있음
  const remove = (v: Target) => {
    setDrafted((d) => { // 뺀 업체를 늦게 나오는 초안으로 보지 않음
      const vendorIds = d?.vendorIds.filter((id) => id !== v.vendorId)
      return d && vendorIds?.length ? { ...d, vendorIds } : undefined
    })
    choose(v, false, sent.find((x) => x.vendorId === v.vendorId)?.draftId)
    box.current!.focus({ preventScroll: true }) // 메일 카드가 사라짐
    box.current!.scrollIntoView({ block: 'end' }) // 결과가 이 카드 아래에 나옴
  }
  const blocked = !!run && needsAck(run)
  const missing = (id: number) => !vendors.some((v) => v.vendorId === id) // 다시 추천한 뒤 표에서 사라진 업체
  const drafting = draft.task?.about ?? (drafted && !drafted.seen ? drafted.vendorIds : []) // 결과를 읽을 때까지 만드는 중으로 봄
  const made = drafted?.seen && !rfqFailed ? sent.filter((v) => drafted.vendorIds.includes(v.vendorId)) : undefined
  const waiting = made?.filter((v) => v.removable).length // 그사이 보낸 업체는 뺌
  const unseen = made?.length === 0 // 초안을 만들었는데 조회 결과가 늦음
  const chosen = selected.filter((id) => !drafting.includes(id) && !sent.some((v) => v.vendorId === id)) // 아직 초안을 요청하지 않은 업체
  const elsewhere = chosen.filter(missing).map((vendorId) => ({ vendorId, vendorName: rfq?.vendors.find((v) => v.vendorId === vendorId)?.vendorName ?? null }))
  const gone = sent.filter((v) => missing(v.vendorId))
  const onTrack = ({ stuck }: { stuck?: Stuck }) => !stuck || (held && stuck.paused) // 진행 중이거나 보류해서 기다림
  const added = found && run?.evalRunId === found.evalRunId ? vendors.length - found.before : undefined
  const late = added === 0 && !!run?.hasMore && !failed && !reading
  const working = closed ? undefined : dig.task ? DIG : rerun.task ? RERUN : run?.next?.stopped === false ? run.next.by : undefined
  const doing = working === DIG ? dig : rerun // 다른 화면에서 요청한 일이라 거절됐으면 그 일도 함께 알림
  const able = !!run && !failed && !readOnly && !closed && !working && !more.task
  const canFind = able && choosable(run) && run.hasMore && !more.stuck?.recheck && !late
  const canDig = able && diggable(run) && dig.stuck?.text !== DIG_LIMIT
  const canRerun = able && rerunnable(run)
  const sync = rfqFailed ? 'failed' : reading || rfq === undefined ? 'reading' : 'done'
  const comparable = !hidden && sent.some((v) => v.replied)
  const form = pickable && !blocked && !!chosen.length && !drafting.length && !unseen && !rfqFailed && rfq !== undefined
  const said = hidden ? [] : [
    removable && (pending.length ? '저장하고 있어요.' : chosen.length ? `${chosen.length}곳 골랐어요. 메일은 아직 보내지 않았어요.` : !pickable || drafting.length || usedUp(run, sent) ? '' : sent.length ? '더 요청할 업체가 있으면 골라 주세요.' : '견적을 요청할 업체를 골라 주세요.'),
    drafting.length > 0 && !closed && onTrack(draft) && (held ? `보류 중이에요. 재개하면 ${drafting.length}곳의 견적요청 메일 초안을 만들어요.` : `${drafting.length}곳의 견적요청 메일 초안을 만들고 있어요.`),
    rfq === undefined && !rfqFailed && pickable && chosen.length > 0 && '견적요청 상태를 불러오고 있어요.',
    !!waiting && `${waiting}곳의 메일 초안을 만들었어요. 승인하기 전에는 메일이 나가지 않아요.`,
    unseen && '만든 초안이 아직 표에 나오지 않았어요.',
    more.task && onTrack(more) && !state && !closed && `${held ? '보류 중이에요. 재개하면 추가 후보를 이어서 찾아요.' : '추가 후보를 찾고 있어요.'} 지금까지 추천한 업체는 그대로 있어요.`,
    !!added && added > 0 && `${added}곳을 더 찾았어요.`,
    late && '찾은 업체가 아직 표에 나오지 않았어요.',
    working && (onTrack(doing) || doing.stuck?.refused) && !state?.wait && `${WORK[working][held ? 'held' : 'running']}${run?.status === 'DONE' && !broken(run) ? ' 지금 추천 결과는 그대로 있어요.' : ''}`,
    dig.task && !closed && dig.callsLeft !== undefined && `조사를 요청할 때 남은 횟수는 ${dig.callsLeft}번이에요.`,
    rerun.task && !closed && rerun.callsLeft === 0 && '조사 횟수를 모두 써서 지금까지 확인한 근거로만 다시 추천해요.',
    fresh && run?.trigger === fresh && renewed(run) && !reading && !failed && WORK[fresh].done,
    run?.next?.stopped && !asking && `${run.next.stopped} 앞에서 추천한 결과를 보여 드려요.`,
  ].filter((text) => typeof text === 'string' && text !== '') as string[]
  const wrong = hidden ? [] : [
    ...removable ? refused : [],
    ...[draft, more].flatMap((t) => t.stuck && !onTrack(t) ? [t.stuck.text] : []),
    ...[{ by: DIG, job: dig }, { by: RERUN, job: rerun }].flatMap(({ by, job }) => job.stuck && !onTrack(job) && (job.stuck.text !== WORK[by].halted || working === by) ? [job.stuck.text] : []),
    ...rfqFailed ? [`견적요청 상태를 불러오지 못했어요.${pickable && chosen.length ? ' 확인한 뒤에 초안을 만들 수 있어요.' : ''}`] : [],
  ]
  const again = hidden ? hidden.again : failed || rfqFailed || state?.wait || tasks.some((t) => t !== reinquiry && t !== nego && t.stuck?.recheck) || (working && !asking) || late || unseen
  const excluded = run && excludedOf(run)
  const notes = [
    run?.isFallbackModel && vendors.length > 0 && `대체 모델이 만든 결과예요. ${blocked ? pickable ? '추천 이유를 확인한 뒤 업체를 고를 수 있어요.' : '아직 담당자가 추천 이유를 확인하지 않았어요.' : '담당자가 추천 이유를 확인했어요.'}`,
    excluded && `제외한 업체: ${excluded}`,
    run && gone.length > 0 && `표에 없는 견적요청 업체: ${gone.map((v) => `${v.name} ${v.text}`).join(', ')}`,
    run?.status === 'DONE' && vendors.length > 0 && !run.hasMore && '같은 조건에서 더 추천할 업체는 없어요.',
    canDig && DIG_NOTE,
  ].filter((note) => note)
  return (
    <div className="cards">
    <Card title={vendors.length ? `추천 업체 ${vendors.length}곳` : '추천 업체'} box={box} linked={!!shown}>
      <div role="status" className="card-body">
        {hidden && <p className="err">{hidden.text}</p>}
        {run === undefined && !failed && !hidden && <p className="muted">추천 결과를 불러오고 있어요.</p>}
        {failed && <p className="err">{run === undefined ? '추천 결과를 불러오지 못했어요.' : '최신 추천 결과를 불러오지 못했어요.'}</p>}
        {closed && !hidden && <p>{closed}</p>}
        {state && <p>{state.text}</p>}
        {run?.criteria.filter((c) => c.isAmbiguous && c.text).map((c) => <p key={c.criterionKey}>“{c.text}”: 이 조건은 모든 업체에서 판단하지 못했어요.{!readOnly && !closed && ' 더 구체적으로 써 주세요.'}</p>)}
      </div>
      {vendors.length > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr>{pickable && <th><span className="sr">견적요청 대상</span></th>}<th>업체</th><th>스펙</th><th>조건</th><th>추천 이유</th><th><span className="sr">근거</span></th></tr></thead>
            <tbody>
              {vendors.map((v) => {
                const [spec, judged] = [specOf(v), judgedOf(v)]
                const going = sent.find((x) => x.vendorId === v.vendorId)
                const locked = !!going || drafting.includes(v.vendorId)
                const checked = locked || (pending.findLast((p) => p.vendorId === v.vendorId)?.on ?? selected.includes(v.vendorId))
                return (
                  <tr key={v.vendorId} className={`click${v === shown ? ' on' : ''}`} onClick={(e) => { opener.current = e.currentTarget.querySelector('.link'); onPanel(keyOf(v)) }}>
                    {pickable && (
                      <td onClick={(e) => e.stopPropagation()}><input className="chk" type="checkbox" aria-label={`${nameOf(v)} 견적요청 대상`} checked={checked} disabled={locked || (blocked && !checked)} onChange={(e) => {
                        if (blocked) box.current!.focus({ preventScroll: true }) // 해제하면 잠겨서 초점을 잃음
                        choose(v, e.target.checked)
                      }} /></td>
                    )}
                    <th scope="row" className="vname">{v.rank !== null && <span className="rank">{v.rank}순위</span>}<b>{nameOf(v)}</b><span>{v.isExistingSupplier ? '기존 거래처' : '신규 업체'}{v.erpTradingStatus === 'UNREGISTERED' && ' · ERP 미등록'}</span>{going && <span>{going.text}</span>}</th>
                    <td><span className={`v ${spec.tone}`}>{spec.text}</span>{spec.sub && <span className="sub">{spec.sub}</span>}</td>
                    <td>{judged.text}{judged.sub && <span className="sub">{judged.sub}</span>}</td>
                    <td className="why">{v.reason}</td>
                    <td><button type="button" className="link" aria-pressed={v === shown} aria-label={`${nameOf(v)} 근거 보기`}>근거</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {run && shown && <EvidencePanel key={shown.vendorId} lineId={lineId} run={run} vendor={shown} busy={reading} onDig={canDig ? (metaCodes) => { onPanel(); digMore([{ vendorId: shown.vendorId, metaCodes }]) } : undefined} onGone={() => setTries((n) => n + 1)} onClose={() => { onPanel(); opener.current?.focus({ preventScroll: true }) }} onSignedOut={onSignedOut} />}
      {notes.length > 0 && <div className="card-note">{notes.map((note) => <p key={note as string}>{note}</p>)}</div>}
      {removable && elsewhere.length > 0 && (
        <div className="card-note">{elsewhere.map((v) => (
          <p key={v.vendorId}>표에 없는 업체도 골라져 있어요: {nameOf(v)} <button type="button" className="link" aria-label={`${nameOf(v)} 대상에서 빼기`} disabled={!!pending.length} onClick={() => {
            box.current!.focus({ preventScroll: true }) // 빼면 버튼이 사라짐
            choose(v, false)
          }}>대상에서 빼기</button></p>
        ))}</div>
      )}
      {prior && run && renewed(run) && <RunCompare key={`${run.evalRunId} 비교`} before={prior} now={run} chosen={[...selected, ...sent.map((v) => v.vendorId)]} onStay={onStay} />}
      {run?.criteria.some((c) => c.text) && <ConditionSection key={`${run.evalRunId} ${broken(run)}`} /* 실패하면 조건이 등록 때로 돌아가 쓰던 글을 다시 읽음 */ empNo={empNo} target={rerunPath} run={run} busy={reading} onStay={onStay} onSubmit={canRerun ? recommendAgain : undefined} />}
      {form && <RfqForm id={formId} lineId={lineId} rfq={rfq!} vendorIds={chosen} locked={reading || !!pending.length} onSubmit={(body) => { begin(); setDrafted(undefined); draft.start(body, chosen) }} />}
      {(pickable || again || canDig || comparable || said.length > 0 || wrong.length > 0) && (
        <div className="card-foot">
          {pickable && blocked && <button type="button" className="btn btn-sec" disabled={!!pending.length} onClick={() => { acknowledge(run); box.current!.focus({ preventScroll: true }) }}>추천 이유를 확인했어요</button>}
          {form && <button type="submit" form={formId} className="btn btn-pri" disabled={!!pending.length} aria-disabled={reading /* 저절로 다시 읽어도 초점을 잃지 않게 잠그지 않음. 보내기는 폼이 막음 */}>{chosen.length}곳 견적요청 초안 만들기</button>}
          {canFind && <button type="button" className="btn btn-sec" aria-disabled={reading} onClick={() => { if (!reading) findMore(run) }}>추가 후보 찾기</button>}
          {canDig && <button type="button" className="btn btn-sec" aria-disabled={reading} onClick={() => { if (!reading) digMore([]) }}>확인 안 된 조건 모두 조사하기</button>}
          {comparable && <button type="button" className="btn btn-sec" onClick={() => { onStay(); setComparing((n) => n + 1) }}>견적 비교하기</button>}
          {again && <button type="button" className="btn btn-sec" disabled={busy} onClick={recheck}>다시 확인</button>}
          <div role="status">
            {said.map((text) => <p className="note" key={text}>{text}</p>)}
            {wrong.map((text, i) => <p className="err" key={i}>{text}</p>)}
          </div>
        </div>
      )}
    </Card>
    <RfqCard empNo={empNo} rfq={rfq} sync={sync} aim={aim} onSearchMore={canFind && run ? () => !reading && !!box.current && (findMore(run), true) : undefined} vendors={sent.filter((v) => !drafting.includes(v.vendorId))} changes={changes} readOnly={readOnly} closed={closed} panel={panel} onPanel={onPanel} onStay={onStay} onSent={reload} onRemove={removable ? remove : undefined}
      jobs={jobs} onAsk={(ask, missingFields) => { onStay(); setAsked(undefined); reinquiry.start({ rfqVendorId: ask.rfqVendorId, missingFields }, ask) }}
      onAnswered={(id) => setRfq((now) => repliedTo(now, id))} onSignedOut={onSignedOut} />
    {notices.length > 0 && <NoticeCard empNo={empNo} rfqId={rfq!.rfqId} vendors={notices} changes={changes} reading={reading} unread={rfqFailed} panel={panel} onPanel={onPanel} onStay={onStay} onChanged={reload} onSignedOut={onSignedOut} />}
    {comparing > 0 && !hidden && <CompareCard key={comparing} empNo={empNo} lineId={lineId} rfq={rfq} sync={sync} isHeld={isHeld} mailing={{ ...jobs[1], forget: forgetNego, leave: leaveNego, start: (rfqVendorId, versionId) => {
      onStay()
      setMailed(undefined)
      const last = sent.find((v) => v.rfqVendorId === rfqVendorId)?.nego
      nego.start({}, { rfqVendorId, before: last?.unsent ? undefined : last?.draftId, target: versionId }, `/negotiation-targets/${encodeURIComponent(versionId)}/drafts`)
    } }} reason={reason} onReason={setReason} frozen={readOnly || !!closed} held={!!held} panel={panel} onPanel={onPanel} onStay={onStay} onGone={reload} onSignedOut={onSignedOut} />}
    </div>
  )
}
