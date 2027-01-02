import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, ApiError, goneOf, sendMessage, type Channel, type Conversation, type Me } from './api'
import { AlertPanel } from './AlertPanel'
import { AuditPanel } from './AuditPanel'
import { Card } from './Card'
import { Composer } from './Composer'
import type { Answered, ScopeConsent } from './consent'
import { ConsentCard } from './ConsentCard'
import { linkNote, onlyPrOf, prOf, titleOf, type ConversationSummary } from './conversations'
import { DraftCard } from './DraftCard'
import { packKey, packShown, relink, saveLine, upToDate, type Draft, type DraftEdit, type DraftLine, type ItemChoice, type Pack } from './draft'
import { afterLoad, afterLoadError, afterResumeError, afterSendError } from './failure'
import { BuyerHome, RequesterHome } from './FirstScreen'
import { hideShown, holdsEnded, isHold, pressable, watchHolds, type HoldAction } from './hold'
import { HoldCard } from './HoldForm'
import { HoldPanel } from './HoldPanel'
import type { Aim, AlertDetail } from './notifications'
import { today } from './Home'
import { ItemChoiceCard } from './ItemChoiceCard'
import { RecommendCard } from './RecommendCard'
import { RequestStage, StageBar } from './StageBar'
import { missedStage, ofDraft, ofLine, type StageRead } from './stages'
import { EDITABLE, FINAL, statusNow, type Outcome } from './submit'
import { piecesOf, type Asked, type Target } from './target'
import { UsagePanel } from './UsagePanel'
import { dropSending, dropSendingSoon, holdSending, keepUnsent, unsentOf } from './unsent'

const SUGGESTIONS: Record<Channel, string[]> = {
  REQUESTER: ['글라스 리프트 핀 20개 필요해요', '내 요청 진행 상황 알려 줘', '지난번이랑 같은 품목 또 필요해요'],
  BUYER: ['오늘 볼 일 정리해 줘', '구매요청 목록 보여 줘', '회신 기한 다가온 견적요청 알려 줘'],
}
const PROMISE: Record<Channel, string> = {
  REQUESTER: '등록 버튼을 누르기 전에는 ERP에 아무것도 올라가지 않아요.',
  BUYER: '메일 발송과 ERP 전송은 승인한 뒤에만 실행돼요.',
}

type Line = { id: string; from: 'user' | 'venfit'; text: string; note?: string; drafts?: string[]; choices?: Choice[]; asked?: Asked[]; holds?: HoldAction[]; consent?: ScopeConsent }
type Choice = ItemChoice & { purchaseRequestId?: string }
type Failure = { text: string; calm?: boolean; info?: boolean; /* 답변이 실패한 것이 아님 */ actions?: { label: string; run: () => void }[] }

const shownDrafts = new Map<string, Map<string, number>>() // 대화마다 본 초안과 버전. 대화 조회(U-004)에 없어, 다른 대화에 다녀와도 카드가 남게 화면 밖에 둠
const shownConsents = new Map<string, ScopeConsent[]>() // 대화마다 물은 용역 제외 동의. 같은 이유로 화면 밖에 둠
const shownHolds = new Map<string, HoldAction[]>() // 대화마다 나온 보류와 재개 버튼. 같은 이유로 화면 밖에 둠

type Props = {
  me: Me
  channel: Channel
  conversationId?: string // 없으면 새 대화
  summary?: ConversationSummary | string // 없으면 찾는 중, 글이면 알지 못하는 까닭
  onCreated: (conversationId: string) => void
  outcomes: Record<string, Outcome>
  onOutcome: (purchaseRequestId: string, now: Outcome) => void
  answers: Record<string, Answered>
  onAnswered: (turnId: string, answered: Answered) => void
  alerted: number // 늘어나면 보던 대화는 그대로 두고 카드만 다시 읽음
  detail?: AlertDetail & { nth: number } // 알림을 누를 때마다 바뀜
  aim?: Aim // 알림이 가리키는 견적
  onTurnEnd: () => void
  onSignedOut: () => void
}

export function Chat({ me, channel, conversationId, summary, outcomes, answers, alerted, detail, aim, onOutcome, onAnswered, onCreated, onTurnEnd, onSignedOut }: Props) {
  const [lines, setLines] = useState<Line[]>([])
  const [phase, setPhase] = useState<'loading' | 'idle' | 'working' | 'failed' | 'closed'>(conversationId ? 'loading' : 'idle')
  const [failure, setFailure] = useState<Failure | null>(null)
  const [lineId, setLineId] = useState<string>() // 이 대화의 품목. 여러 개면 어느 것인지 알 수 없어 비워 둠
  const [panel, setPanel] = useState<string>() // 열린 상세 패널. 첫 화면과 카드도 함께 써서 한 번에 하나만 열림
  const [reads, setReads] = useState(0) // 대화를 불러오거나 답변을 받은 횟수
  const [staged, setStaged] = useState<StageRead>() // 구매 담당자가 보는 품목의 진행 단계
  useEffect(() => { if (detail) setPanel('alert') }, [detail])
  const meter = useRef<HTMLButtonElement>(null) // 패널을 닫으면 돌아갈 버튼
  const holder = useRef<HTMLButtonElement>(null)
  const number = useRef<HTMLButtonElement>(null)
  const recorder = useRef<HTMLButtonElement>(null)
  const id = useRef(conversationId) // 새 대화는 첫 문장을 보낼 때 생김
  const running = useRef<AbortController>(undefined)
  const versions = useRef(new Map(shownDrafts.get(conversationId ?? ''))) // 구매요청 초안마다 마지막으로 본 버전. 떠난 화면에 늦게 온 응답이 이 화면의 버전을 올리지 않게 복사함
  const awaited = useRef(new Map<string, (d: Draft) => boolean>()) // 버전만으로는 최신인지 모를 때 초안이 갖춰야 할 것
  const lastDraft = useRef<string>(undefined)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [unread, setUnread] = useState<Record<string, string | undefined>>({}) // 최신 내용을 불러오지 못한 초안의 오류 코드
  const [veiled, setVeiled] = useState<Record<string, boolean>>({}) // 볼 수 없어 가린 초안. 읽힐 때까지 드러내지 않음
  const [packs, setPacks] = useState<Record<string, Partial<Pack> | undefined>>({}) // 적던 포장당 수량. 손댄 칸만 담음
  const [edits, setEdits] = useState<Record<string, DraftEdit | undefined>>({}) // 초안이 갱신돼 카드가 새 답변으로 옮겨 가도 적던 값이 남게 여기 둠
  const [saving, setSaving] = useState(false)
  const [settling, setSettling] = useState(0) // 불러오는 중인 초안 수
  const left = useRef(false) // 다른 대화로 옮기거나 로그아웃함
  const readAt = useRef(new Map<string, string>()) // 초안마다 최신 내용을 마지막으로 읽은 때

  // U-010. 이벤트에는 품목행 ID만 있어 품목명은 초안에서 가져옴
  const readDraft = async (purchaseRequestId: string) => {
    const d = await api<Draft>('GET', `/purchase-requests/${encodeURIComponent(purchaseRequestId)}/draft`, { signal: AbortSignal.timeout(10_000) }) // 카드의 버튼을 계속 잠가 두지 않게 함
    versions.current.set(purchaseRequestId, Math.max(d.versionNo, versions.current.get(purchaseRequestId) ?? 0))
    setDrafts((all) => all[purchaseRequestId]?.versionNo > d.versionNo ? all : { ...all, [purchaseRequestId]: d })
    setUnread((all) => goneOf({ code: all[purchaseRequestId] ?? '' }, '') ? { ...all, [purchaseRequestId]: undefined } : all)
    setVeiled((all) => ({ ...all, [purchaseRequestId]: false }))
    return d
  }

  // 조회는 읽기 전용 DB에서 와서 방금 바뀐 내용보다 늦을 수 있음. 끝내 못 읽으면 오류 코드를 돌려줌
  const latest = async (purchaseRequestId: string): Promise<Draft | string | undefined> => {
    let last = 'OUTDATED'
    for (let tries = 0; tries < 3; tries++) {
      if (tries) await new Promise((r) => setTimeout(r, 1000))
      if (left.current) return
      try {
        const d = await readDraft(purchaseRequestId)
        if (d.versionNo >= versions.current.get(purchaseRequestId)! && awaited.current.get(purchaseRequestId)?.(d) !== false) {
          awaited.current.delete(purchaseRequestId)
          readAt.current.set(purchaseRequestId, new Date().toISOString())
          return d
        }
        last = 'OUTDATED'
      } catch (e) {
        const { code } = e as ApiError
        if (code !== 'NOT_FOUND') return typeof code === 'string' ? code : 'UNKNOWN' // 시간 초과의 code는 숫자임
        last = code // 방금 만든 초안은 아직 없다고 올 수 있어 몇 번 더 읽음
      }
    }
    return last
  }

  const showDraft = async (purchaseRequestId: string, until?: (d: Draft) => boolean) => {
    if (until) awaited.current.set(purchaseRequestId, until)
    setUnread((all) => ({ ...all, [purchaseRequestId]: undefined }))
    setSettling((n) => n + 1)
    const got = await latest(purchaseRequestId)
    if (left.current) return
    if (got === 'AUTH_REQUIRED') { onSignedOut(); return }
    if (typeof got === 'string') setUnread((all) => ({ ...all, [purchaseRequestId]: got }))
    if (typeof got === 'string' && goneOf({ code: got }, '')) setVeiled((all) => ({ ...all, [purchaseRequestId]: true }))
    // 카드가 뜨면서 자리가 밀린 버튼을 잘못 누르지 않게, 눈에 들어올 때까지 잠가 둠
    setTimeout(() => setSettling((n) => n - 1), 500)
    return typeof got === 'string' ? undefined : got
  }

  const saved = (purchaseRequestId: string, lineId: string, saved: { versionNo: number; line?: Partial<DraftLine> }) => {
    const before = versions.current.get(purchaseRequestId)!
    versions.current.set(purchaseRequestId, saved.versionNo)
    setDrafts((all) => all[purchaseRequestId] ? { ...all, [purchaseRequestId]: saveLine(all[purchaseRequestId], before, lineId, saved) } : all)
    void showDraft(purchaseRequestId) // 응답에 없는 초안 상태(등록할 수 있는지)를 가져옴
  }

  // U-015. 동의해서 만든 초안을 물은 답변 아래에 이음
  const agreed = (messageId: string, purchaseRequestId: string, versionNo: number) => {
    versions.current.set(purchaseRequestId, Math.max(versionNo, versions.current.get(purchaseRequestId) ?? 0))
    lastDraft.current = purchaseRequestId
    setLines((all) => all.map((l) => l.id === messageId ? { ...l, drafts: [...(l.drafts ?? []).filter((d) => d !== purchaseRequestId), purchaseRequestId] } : l))
    void showDraft(purchaseRequestId)
    onTurnEnd() // 초안이 생겨 왼쪽 목록이 바뀜
  }

  const start = () => {
    running.current?.abort()
    running.current = new AbortController()
    setFailure(null)
    return running.current.signal
  }

  const load = async () => {
    const signal = start()
    setPhase('loading')
    try {
      const c = await api<Conversation>('GET', `/chat/sessions/${encodeURIComponent(id.current!)}`, { signal })
      dropSending() // 로그인이 살아 있어 앞서 보낸 글은 되돌릴 일이 없음
      const known = [...versions.current.keys()]
      setLines(relink(c.messages, known, shownConsents.get(id.current!), shownHolds.get(id.current!)))
      for (const d of known) void showDraft(d)
      setLineId(channel === 'BUYER' && c.currentStatus.length === 1 ? c.currentStatus[0].purchaseRequestLineId : undefined)
      setReads((n) => n + 1)
      setPhase(c.isReadOnly ? 'closed' : 'idle')
      const notice = afterLoad(c)
      if (notice) setFailure({ ...notice, calm: true, actions: notice.again.map((to) => to === 'reload' ? reload : { label: '이어쓰기', run: () => void resume(c.isReadOnly ? 'closed' : 'idle') }) })
    } catch (error) {
      if (signal.aborted) return
      const e = error as ApiError
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      setReads((n) => n + 1) // 볼 수 없게 된 대화면 카드도 다시 확인해 가림
      const { phase, text, again } = afterLoadError(e)
      setPhase(phase)
      setFailure({ text, actions: again && [reload] })
    }
  }
  const reload = { label: '다시 불러오기', run: load }

  // U-005. 버튼을 눌렀을 때만 부름. 읽기 전용이던 대화는 성공했을 때만 입력창을 엶
  const resume = async (before: 'closed' | 'idle') => {
    const signal = start()
    if (before === 'idle') setPhase('loading')
    setFailure({ text: '하던 업무를 확인하고 있어요.', calm: true, info: true })
    try {
      await api('POST', `/chat/sessions/${encodeURIComponent(id.current!)}/resume`, { body: {} }) // 떠나도 끊지 않음. 끝난 뒤에 목록을 새로 받아야 함
      if (signal.aborted) return
      setPhase('idle')
      setFailure({ text: '하던 업무를 이어 갈 수 있어요. 필요한 내용을 말씀해 주세요.', calm: true, info: true })
    } catch (error) {
      if (signal.aborted) return
      const e = error as ApiError
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      const { text, again, closed } = afterResumeError(e)
      if (closed && document.activeElement?.closest('.composer')) thread.current!.closest('main')!.querySelector<HTMLElement>('.top')!.focus() // 입력창이 사라짐
      setPhase(closed ? 'closed' : before)
      setFailure({ text, info: true, actions: again && [again === 'reload' ? reload : { label: '다시 시도', run: () => void resume(before) }] })
    } finally {
      onTurnEnd() // 응답을 못 받았거나 다른 대화로 옮겼어도 이어졌을 수 있어 왼쪽 목록을 새로 받음
    }
    setReads((n) => n + 1) // 이어졌거나 볼 수 없게 됐으면 카드도 다시 확인함
  }

  const send = async (text: string, clientMessageId: string) => {
    const signal = start()
    setPhase('working')
    holdSending(me.empNo, id.current, text)
    const answerId = `${clientMessageId}-answer`
    let sent = false
    let turnId = ''
    let completed = false
    const changed = new Set<string>()
    const answer = (change: (line: Line) => Line) => setLines((all) => {
      const last = all.at(-1)!
      return last.id === answerId ? [...all.slice(0, -1), change(last)] : [...all, change({ id: answerId, from: 'venfit', text: '' })]
    })
    try {
      if (!id.current) {
        const created = await api<{ conversationId: string }>('POST', '/chat/sessions', { body: { channel }, signal })
        id.current = created.conversationId
        shownDrafts.set(id.current, versions.current)
        onCreated(created.conversationId)
        holdSending(me.empNo, id.current, text)
      }
      for await (const { type, data } of sendMessage(id.current, clientMessageId, text, signal, dropSending)) {
        sent = true
        if (type === 'turn.started') {
          turnId = data.turnId as string
        } else if (type === 'message.delta') {
          answer((l) => ({ ...l, text: l.text + data.text }))
        } else if (type === 'draft.updated') {
          const { purchaseRequestId, versionNo } = data as Draft
          versions.current.set(purchaseRequestId, versionNo)
          lastDraft.current = purchaseRequestId
          changed.add(purchaseRequestId)
          setUnread((all) => ({ ...all, [purchaseRequestId]: undefined }))
          answer((l) => ({ ...l, drafts: [...(l.drafts ?? []).filter((d) => d !== purchaseRequestId), purchaseRequestId] }))
        } else if (type === 'item.choice') {
          // 이벤트에 구매요청 ID가 없음. 초안을 읽기 전까지만 바로 앞의 draft.updated와 이음
          const choice = { ...data as ItemChoice, purchaseRequestId: lastDraft.current }
          answer((l) => ({ ...l, choices: [...l.choices ?? [], choice] }))
        } else if (type === 'target.choice') {
          answer((l) => ({ ...l, asked: [...l.asked ?? [], { at: l.text.length, targets: (data as { candidates: Target[] }).candidates }] }))
        } else if (type === 'scope.consent.required' && channel === 'REQUESTER') {
          const consent = { ...data as Omit<ScopeConsent, 'turnId'>, turnId }
          shownConsents.set(id.current, [...shownConsents.get(id.current) ?? [], consent])
          answer((l) => ({ ...l, consent }))
        } else if (type === 'action.suggested' && channel === 'BUYER' && isHold(data as object)) {
          const hold = { ...data as HoldAction, at: Date.now(), turnId }
          shownHolds.set(id.current, [...shownHolds.get(id.current) ?? [], hold])
          answer((l) => ({ ...l, holds: [...l.holds ?? [], hold] }))
        } else if (type === 'turn.completed') {
          completed = true
          break // 서버가 연결을 늦게 닫아도 기다리지 않음
        }
      }
      if (!completed) throw new ApiError('CUT', '')
      setReads((n) => n + 1)
      setPhase('idle')
    } catch (e) {
      if (signal.aborted && signal.reason !== 'stop') return
      setReads((n) => n + 1) // 멈추거나 끊겨도 추천은 바뀌었을 수 있음
      setPhase('idle')
      if (signal.aborted) {
        dropSending()
        return setFailure({ text: '기다리기를 멈췄어요. 벤핏이 이미 시작한 답변은 계속 만들어질 수 있어요.', calm: true, actions: id.current ? [reload] : undefined })
      }
      const refused = sent || !(e instanceof ApiError) ? undefined : e
      if (refused?.code === 'AUTH_REQUIRED') return onSignedOut()
      const { phase, text: why, again } = afterSendError(refused)
      setPhase(phase)
      setFailure({ text: why, actions: again && [again === 'reload' ? reload : { label: '다시 보내기', run: () => void send(text, clientMessageId) }] })
    } finally {
      onTurnEnd() // 끊기거나 다른 대화로 옮겨도 서버에는 글이 남음
      for (const d of changed) void showDraft(d)
    }
  }

  const ask = (text: string) => {
    const clientMessageId = crypto.randomUUID()
    stick.current = true
    lastTop.current = 0 // 보내면 위를 보고 있었어도 맨 아래로 감
    setLines((all) => {
      const last = all.at(-1)
      const kept = failure && last && (!failure.info || last.from === 'user') ? [...all.slice(0, -1), { ...last, note: last.from === 'user' ? '답변을 받지 못했어요' : '답변이 중간에 멈췄어요' }] : all
      return [...kept, { id: clientMessageId, from: 'user', text }]
    })
    void send(text, clientMessageId)
  }
  // 누른 버튼이 사라져도 초점을 잃지 않게 입력창으로 옮김
  const askFrom = (text: string) => { ask(text); thread.current!.parentElement!.querySelector('textarea')!.focus() }

  useEffect(() => {
    left.current = false
    if (id.current) {
      shownDrafts.set(id.current, versions.current)
      void load()
    }
    return () => {
      left.current = true
      running.current?.abort()
      dropSendingSoon()
    }
    // 다른 대화로 옮기면 App이 key를 바꿔 새로 그림
  }, [])
  const held = useSyncExternalStore(watchHolds, holdsEnded)
  useEffect(() => setStaged(undefined), [lineId]) // 다른 품목의 단계를 남기지 않음

  // 답하는 중에 다른 대화에 다녀와도 이어지게, 카드가 아니라 남긴 결과를 보고 이음
  useEffect(() => {
    for (const l of lines) {
      const draft = l.consent && answers[l.consent.turnId]?.draft
      if (draft && draft.versionNo > (versions.current.get(draft.purchaseRequestId) ?? -1)) agreed(l.id, draft.purchaseRequestId, draft.versionNo)
    }
  }, [lines, answers])

  // 맨 아래를 보고 있을 때만 새 글을 따라 내려감. 조금이라도 위로 올리면 멈춤
  const thread = useRef<HTMLDivElement>(null)
  const stick = useRef(!!conversationId) // 첫 화면은 위에서부터 보여 줌
  const lastTop = useRef(0)
  // 브라우저의 위치 보정은 위를 읽을 때만 씀. 따라 내려가는 중에 켜 두면 위로 올린 것으로 잘못 봄
  const anchor = () => { thread.current!.style.overflowAnchor = stick.current ? 'none' : 'auto' }
  const watch = () => {
    const t = thread.current!
    if (t.scrollHeight - t.scrollTop - t.clientHeight < 4) stick.current = true
    else if (t.scrollTop < lastTop.current) stick.current = false
    anchor()
    lastTop.current = t.scrollTop
  }
  useLayoutEffect(() => {
    const t = thread.current!
    if (t.scrollTop < lastTop.current) watch() // 스크롤 이벤트보다 새 글이 먼저 온 경우
    anchor()
    if (stick.current) t.scrollTop = t.scrollHeight
    lastTop.current = t.scrollTop
  }, [lines, phase, failure, drafts, unread])
  // 입력창이 커지거나 카드가 늘어나도 마지막 줄이 가려지지 않게 함
  useEffect(() => {
    const t = thread.current!
    const resized = new ResizeObserver(() => { if (stick.current) t.scrollTop = t.scrollHeight })
    resized.observe(t)
    resized.observe(t.firstElementChild!) // 위쪽 카드가 늦게 커져도 마지막 줄을 따라감
    return () => resized.disconnect()
  }, [])

  const draftLines: Record<string, DraftLine> = Object.fromEntries(Object.values(drafts).flatMap((d) => d.lines.map((l) => [l.purchaseRequestLineId, { ...l, purchaseRequestId: d.purchaseRequestId }])))
  const lastDraftOf = new Map(lines.flatMap((l) => l.drafts?.map((d) => [d, l] as const) ?? []))
  const lastChoice = new Map(lines.flatMap((l) => l.choices ?? []).map((c) => [c.purchaseRequestLineId, c]))
  const lastConsent = lines.findLast((l) => l.consent)
  const lastAsked = lines.findLast((l) => l.asked)
  const lastHold = new Map(lines.flatMap((l) => pressable(l.holds ?? [])).map((h) => [h.target, h]))
  const locked = phase !== 'idle' || saving || settling > 0
  const draftCard = (d: string) => (
    <DraftCard
      key={d} draft={upToDate(drafts[d], versions.current.get(d)!)} failed={unread[d]} hidden={!!veiled[d]} locked={locked}
      result={outcomes[d]?.result} onResult={(result) => onOutcome(d, { result })}
      edit={edits[d]} onEdit={(e) => setEdits((all) => ({ ...all, [d]: e }))}
      packOf={(line) => packShown(line, packs[packKey(line)], lastChoice.get(line.purchaseRequestLineId)?.items)}
      onPack={(line, p) => setPacks((all) => ({ ...all, [packKey(line)]: p && { ...all[packKey(line)], ...p } }))}
      onReload={(until) => showDraft(d, until)} onSaved={(lineId, s) => saved(d, lineId, s)} onSaving={setSaving}
      onStatus={(seen) => { onOutcome(d, { seen }); onTurnEnd() }} onSignedOut={onSignedOut}
    />
  )
  const choiceCard = (c: Choice, i: number) => {
    const line = draftLines[c.purchaseRequestLineId]
    const d = line?.purchaseRequestId ?? c.purchaseRequestId ?? ''
    const status = statusNow(drafts[d], outcomes[d]?.seen)
    return (
      <ItemChoiceCard
        key={i} choice={c} purchaseRequestId={d || undefined} line={line} stale={lastChoice.get(c.purchaseRequestLineId) !== c}
        ended={FINAL.includes(status!)} waiting={![undefined, ...EDITABLE, ...FINAL].includes(status)} draft={upToDate(drafts[d], versions.current.get(d)!)}
        locked={locked} versions={versions.current} readDraft={readDraft} onSaved={saved} onSaving={setSaving} onSignedOut={onSignedOut}
      />
    )
  }
  const targetCard = (targets: Target[], stale: boolean) => (
    <Card title="구매요청 고르기">
      <ul className="picks">
        {targets.map((t) => (
          <li key={t.purchaseRequestId}><button type="button" disabled={locked || stale || !t.erpPrNo} onClick={() => askFrom(`구매요청 ${t.erpPrNo}`)}><b className="mono">{t.erpPrNo ?? 'PR 번호 없음'}</b><span>{t.itemNames.join(', ')}</span></button></li>
        ))}
      </ul>
    </Card>
  )
  const info = typeof summary === 'string' ? undefined : summary
  const prNo = onlyPrOf(info)
  const newest = lines.flatMap((l) => l.drafts ?? []).at(-1)
  const status = newest && !veiled[newest] ? statusNow(drafts[newest], outcomes[newest]?.seen) : undefined
  const drafting = newest ? ofDraft(status, unread[newest], readAt.current.get(newest)) : undefined // 이 대화에서 만드는 구매요청
  // 만드는 중인 구매요청은 단계 표시가 상태를 알림
  const linkless = (lineId || (channel === 'REQUESTER' && lines.length > 0 && !newest)) && (typeof summary === 'string' ? summary : info && linkNote(info, !!lineId))
  const waiting = phase === 'working' && lines.at(-1)?.from === 'user'
  const fresh = !lines.length && !lineId && phase === 'idle' && !failure
  const FirstScreen = channel === 'BUYER' ? BuyerHome : RequesterHome
  const title = lines.find((l) => l.from === 'user')?.text ?? ((phase === 'loading' && !reads) || (conversationId && !summary) ? '' : info ? titleOf(info) : '새 대화') // 담당자의 품목 대화는 쓴 말 없이 시작함
  return (
    <main className="main">
      <header className="top" tabIndex={-1}>
        {fresh ? today() : <h1>{title}</h1>}
        {lineId && prNo ? <button type="button" className="link mono" aria-pressed={panel === 'request'} aria-label={`${prNo} 구매요청 상세`} ref={number} onClick={() => setPanel(panel === 'request' ? undefined : 'request')}>{prNo}</button>
          : info && prOf(info) && <span className="mono">{prOf(info)}</span>}
        {lineId && prNo && <button type="button" className="btn btn-sec" aria-pressed={panel === 'usage'} ref={meter} onClick={() => setPanel(panel === 'usage' ? undefined : 'usage')}>AI 사용량</button>}
        {lineId && prNo && <button type="button" className="btn btn-sec" aria-pressed={panel === 'hold'} ref={holder} onClick={() => { hideShown(); setPanel(panel === 'hold' ? undefined : 'hold') }}>보류·재개</button>}
        {lineId && prNo && <button type="button" className="btn btn-sec" aria-pressed={panel === 'audit'} ref={recorder} onClick={() => setPanel(panel === 'audit' ? undefined : 'audit')}>업무 기록</button>}
      </header>
      {linkless && <p className="top-note" role="status">{linkless}</p>}
      {channel === 'BUYER' ? lineId && staged && <StageBar read={staged} onAgain={() => {
        setStaged(staged.row && { row: staged.row })
        setReads((n) => n + 1)
      }} />
        : prNo ? <RequestStage key={prNo} prNo={prNo} before={status === 'REGISTERED' ? drafting : undefined} changes={reads + alerted} onSignedOut={onSignedOut} />
          : !info?.prNos.length && drafting && <StageBar read={drafting} onAgain={() => void showDraft(newest!)} />}
      {detail && panel === 'alert' && <AlertPanel key={detail.nth} me={me} detail={detail} onClose={() => { setPanel(undefined); document.querySelector<HTMLElement>('.alert-btn')?.focus() }} onSignedOut={onSignedOut} />}
      {lineId && prNo && panel === 'request' && <AlertPanel me={me} detail={{ requestNo: prNo, lineIds: [] }} changes={reads + alerted} onClose={() => { setPanel(undefined); number.current?.focus() }} onSignedOut={onSignedOut} />}
      {lineId && prNo && panel === 'usage' && <UsagePanel prNo={prNo} lineId={lineId} changes={reads + alerted + held} onClose={() => { setPanel(undefined); meter.current?.focus() }} onSignedOut={onSignedOut} />}
      {lineId && prNo && panel === 'hold' && <HoldPanel me={me} prNo={prNo} lineId={lineId} changes={reads + alerted + held} onClose={() => { setPanel(undefined); holder.current?.focus() }} onSignedOut={onSignedOut} />}
      {lineId && prNo && panel === 'audit' && <AuditPanel me={me} prNo={prNo} lineId={lineId} changes={reads + alerted + held} onClose={() => { setPanel(undefined); recorder.current?.focus() }} onSignedOut={onSignedOut} />}
      <div className="thread" ref={thread} onScroll={watch}>
        <div className={`col${fresh ? ' home' : ''}`} aria-busy={phase === 'loading' || phase === 'working'}>
          {fresh && <FirstScreen empNo={me.empNo} name={me.displayName} panel={panel} onPanel={setPanel} onAsk={askFrom} onSignedOut={onSignedOut} />}
          {lineId && <div className="msg-ai"><span className="ai-mark" aria-hidden="true" /><RecommendCard key={lineId} empNo={me.empNo} lineId={lineId} changes={reads + alerted + held} readOnly={phase === 'closed'} aim={aim} panel={panel} onPanel={setPanel} onStay={() => { stick.current = false }} onLine={(read) => setStaged((old) => read instanceof Error ? missedStage(old, (read as ApiError).code) : { row: ofLine(read) })} onSignedOut={onSignedOut} /></div>}
          {lines.map((l) => l.from === 'user'
            ? <Fragment key={l.id}><div className="msg-user enter"><span className="sr">나: </span>{l.text}</div>{l.note && <p className="note">{l.note}</p>}</Fragment>
            : <div key={l.id} className={`msg-ai${phase === 'working' && l === lines.at(-1) ? ' working' : ''}`}><span className="ai-mark" aria-hidden="true" /><div>{piecesOf(l.text, l.asked).map(({ text, targets }, i) => <Fragment key={i}>{(text || !i) && <p>{!i && <span className="sr">벤핏: </span>}{text}</p>}{targets && targetCard(targets, l !== lastAsked)}</Fragment>)}{l.note && <p className="note">{l.note}</p>}{l.consent && <ConsentCard conversationId={id.current!} asked={l.consent} answered={answers[l.consent.turnId]} onAnswered={(a) => onAnswered(l.consent!.turnId, a)} stale={l !== lastConsent} locked={locked} onRefused={() => { for (const d of lastDraftOf.keys()) void showDraft(d) }} onSaving={setSaving} onSignedOut={onSignedOut} />}{/* 지금 할 일인 품목 고르기가 맨 아래에 보이게 초안을 위에 둠 */}{l.drafts?.map((d) => lastDraftOf.get(d) === l && draftCard(d))}{l.choices?.map(choiceCard)}{l.holds && pressable(l.holds).map((h) => <HoldCard key={`${h.type} ${h.target} ${h.at}`} empNo={me.empNo} action={h} newer={lastHold.get(h.target) === h ? undefined : lastHold.get(h.target)} onSignedOut={onSignedOut} />)}{l.holds && pressable(l.holds) !== l.holds && <p className="note">품목이 여러 개예요. 어느 품목인지 하나씩 말씀해 주시면 버튼을 보여 드릴게요.</p>}</div></div>)}
          {waiting && <div className="msg-ai working enter"><span className="ai-mark" aria-hidden="true" /><p><span className="shimmer">요청을 읽는 중</span></p></div>}
          {failure && (
            <div className={`msg-ai${failure.calm ? '' : ' error'}`} role={failure.calm ? 'status' : 'alert'}>
              <span className="ai-mark" aria-hidden="true" />
              <div><p>{failure.text}</p>{failure.actions?.map((a) => <button key={a.label} type="button" className="btn btn-sec" disabled={saving} onClick={(e) => { a.run(); e.currentTarget.closest('main')!.querySelector<HTMLElement>(phase === 'closed' ? '.top' : 'textarea')!.focus() }}>{a.label}</button>)}</div>
            </div>
          )}
        </div>
      </div>
      <p className="sr" role="status">{phase === 'working' ? '벤핏이 답하는 중' : phase === 'idle' && lines.at(-1)?.from === 'venfit' && !failure ? '답변 끝' : ''}</p>
      {phase !== 'closed' && (
        <div className="dock">
          <div className="dock-in">
            <Composer initial={unsentOf(me.empNo, conversationId)} onType={(text) => keepUnsent(me.empNo, id.current, text)} suggestions={fresh ? SUGGESTIONS[channel] : []} working={phase === 'working'} blocked={phase === 'loading' || phase === 'failed' || saving} onSend={ask} onStop={() => running.current?.abort('stop')} />
            {!(fresh && channel === 'BUYER') && <p className="dock-note">{PROMISE[channel]}</p>}
          </div>
        </div>
      )}
    </main>
  )
}
