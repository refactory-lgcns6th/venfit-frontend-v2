import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, ApiError, sendMessage, type Channel, type Conversation, type Me } from './api'
import { Composer } from './Composer'
import { onlyPrOf, type ConversationSummary } from './conversations'
import { afterLoadError, afterSendError } from './failure'
import { today } from './Home'
import { BuyerHome, RequesterHome } from './FirstScreen'
import { RecommendCard } from './RecommendCard'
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

type Line = { id: string; from: 'user' | 'venfit'; text: string; note?: string }
type Failure = { text: string; calm?: boolean; action?: { label: string; run: () => void } }

type Props = {
  me: Me
  channel: Channel
  conversationId?: string // 없으면 새 대화
  summary?: ConversationSummary | null // 없으면 찾는 중, null이면 찾지 못함
  onCreated: (conversationId: string) => void
  alerted: number // 늘어나면 보던 대화는 그대로 두고 카드만 다시 읽음
  onTurnEnd: () => void
  onSignedOut: () => void
}

export function Chat({ me, channel, conversationId, summary, alerted, onCreated, onTurnEnd, onSignedOut }: Props) {
  const [lines, setLines] = useState<Line[]>([])
  const [phase, setPhase] = useState<'loading' | 'idle' | 'working' | 'failed' | 'closed'>(conversationId ? 'loading' : 'idle')
  const [failure, setFailure] = useState<Failure | null>(null)
  const [lineId, setLineId] = useState<string>() // 이 대화의 품목. 여러 개면 어느 것인지 알 수 없어 비워 둠
  const [panel, setPanel] = useState<string>() // 열린 상세 패널
  const [reads, setReads] = useState(0) // 대화를 불러오거나 답변을 받은 횟수
  const meter = useRef<HTMLButtonElement>(null) // 패널을 닫으면 돌아갈 버튼
  const id = useRef(conversationId) // 새 대화는 첫 문장을 보낼 때 생김
  const running = useRef<AbortController>(undefined)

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
      setLines(c.messages.map((m) => ({ id: m.chatMessageId, from: m.role === 'USER' ? 'user' : 'venfit', text: m.content })))
      setLineId(channel === 'BUYER' && c.currentStatus.length === 1 ? c.currentStatus[0].purchaseRequestLineId : undefined)
      setReads((n) => n + 1)
      setPhase(c.isReadOnly ? 'closed' : 'idle')
      if (c.isReadOnly) setFailure({ text: c.readOnlyReason ?? '읽기만 할 수 있는 대화예요. 새 대화에서 이어 주세요.', calm: true })
      else if (c.messages.at(-1)?.role === 'USER') setFailure({ text: '아직 답변이 없어요. 만드는 중일 수 있으니 잠시 뒤 다시 불러와 주세요.', calm: true, action: { label: '다시 불러오기', run: load } })
    } catch (error) {
      if (signal.aborted) return
      const e = error as ApiError
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      setReads((n) => n + 1) // 볼 수 없게 된 대화면 카드도 다시 확인해 가림
      const { phase, text, again } = afterLoadError(e)
      setPhase(phase)
      setFailure({ text, action: again && { label: '다시 불러오기', run: load } })
    }
  }

  const send = async (text: string, clientMessageId: string) => {
    const signal = start()
    setPhase('working')
    holdSending(me.empNo, id.current, text)
    const answerId = `${clientMessageId}-answer`
    let sent = false
    let completed = false
    try {
      if (!id.current) {
        const created = await api<{ conversationId: string }>('POST', '/chat/sessions', { body: { channel }, signal })
        id.current = created.conversationId
        onCreated(created.conversationId)
        holdSending(me.empNo, id.current, text)
      }
      for await (const { type, data } of sendMessage(id.current, clientMessageId, text, signal, dropSending)) {
        sent = true
        if (type === 'message.delta') {
          setLines((all) => {
            const last = all.at(-1)!
            return last.id === answerId ? [...all.slice(0, -1), { ...last, text: last.text + data.text }] : [...all, { id: answerId, from: 'venfit', text: String(data.text) }]
          })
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
      const reload = { label: '다시 불러오기', run: load }
      setReads((n) => n + 1) // 멈추거나 끊겨도 추천은 바뀌었을 수 있음
      setPhase('idle')
      if (signal.aborted) {
        dropSending()
        return setFailure({ text: '기다리기를 멈췄어요. 벤핏이 이미 시작한 답변은 계속 만들어질 수 있어요.', calm: true, action: id.current ? reload : undefined })
      }
      const refused = sent || !(e instanceof ApiError) ? undefined : e
      if (refused?.code === 'AUTH_REQUIRED') return onSignedOut()
      const { phase, text: why, again } = afterSendError(refused)
      setPhase(phase)
      setFailure({ text: why, action: again && (again === 'reload' ? reload : { label: '다시 보내기', run: () => void send(text, clientMessageId) }) })
    } finally {
      onTurnEnd() // 끊기거나 다른 대화로 옮겨도 서버에는 글이 남음
    }
  }

  const ask = (text: string) => {
    const clientMessageId = crypto.randomUUID()
    stick.current = true
    lastTop.current = 0 // 보내면 위를 보고 있었어도 맨 아래로 감
    setLines((all) => {
      const last = all.at(-1)
      const kept = failure && last ? [...all.slice(0, -1), { ...last, note: last.from === 'user' ? '답변을 받지 못했어요' : '답변이 중간에 멈췄어요' }] : all
      return [...kept, { id: clientMessageId, from: 'user', text }]
    })
    void send(text, clientMessageId)
  }

  useEffect(() => {
    if (id.current) void load()
    return () => {
      running.current?.abort()
      dropSendingSoon()
    }
    // 다른 대화로 옮기면 App이 key를 바꿔 새로 그림
  }, [])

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
  }, [lines, phase, failure])
  // 입력창이 커지거나 카드가 늘어나도 마지막 줄이 가려지지 않게 함
  useEffect(() => {
    const t = thread.current!
    const resized = new ResizeObserver(() => { if (stick.current) t.scrollTop = t.scrollHeight })
    resized.observe(t)
    resized.observe(t.firstElementChild!) // 위쪽 카드가 늦게 커져도 마지막 줄을 따라감
    return () => resized.disconnect()
  }, [])

  const prNo = onlyPrOf(summary)
  const waiting = phase === 'working' && lines.at(-1)?.from === 'user'
  const fresh = !lines.length && !lineId && phase === 'idle' && !failure
  const FirstScreen = channel === 'BUYER' ? BuyerHome : RequesterHome
  const title = lines.find((l) => l.from === 'user')?.text ?? (phase === 'loading' ? '' : '새 대화')
  return (
    <main className="main">
      <header className="top">
        {fresh ? today() : <h1>{title}</h1>}
        {prNo && <span className="mono">{prNo}</span>}
        {lineId && summary === null && <span role="status">PR 번호를 찾지 못했어요.</span>}
        {lineId && prNo && <button type="button" className="btn btn-sec" aria-pressed={panel === 'usage'} ref={meter} onClick={() => setPanel(panel === 'usage' ? undefined : 'usage')}>AI 사용량</button>}
      </header>
      {lineId && prNo && panel === 'usage' && <UsagePanel prNo={prNo} lineId={lineId} changes={reads + alerted} onClose={() => { setPanel(undefined); meter.current?.focus() }} onSignedOut={onSignedOut} />}
      <div className="thread" ref={thread} onScroll={watch}>
        <div className={`col${fresh ? ' home' : ''}`} aria-busy={phase === 'loading' || phase === 'working'}>
          {fresh && <FirstScreen name={me.displayName} onAsk={(text) => { ask(text); thread.current!.parentElement!.querySelector('textarea')!.focus() }} onSignedOut={onSignedOut} />}
          {lineId && <div className="msg-ai"><span className="ai-mark" aria-hidden="true" /><RecommendCard key={lineId} empNo={me.empNo} lineId={lineId} changes={reads + alerted} readOnly={phase === 'closed'} panel={panel} onPanel={setPanel} onStay={() => { stick.current = false }} onSignedOut={onSignedOut} /></div>}
          {lines.map((l) => l.from === 'user'
            ? <Fragment key={l.id}><div className="msg-user enter"><span className="sr">나: </span>{l.text}</div>{l.note && <p className="note">{l.note}</p>}</Fragment>
            : <div key={l.id} className={`msg-ai${phase === 'working' && l === lines.at(-1) ? ' working' : ''}`}><span className="ai-mark" aria-hidden="true" /><div><p><span className="sr">벤핏: </span>{l.text}</p>{l.note && <p className="note">{l.note}</p>}</div></div>)}
          {waiting && <div className="msg-ai working enter"><span className="ai-mark" aria-hidden="true" /><p><span className="shimmer">요청을 읽는 중</span></p></div>}
          {failure && (
            <div className={`msg-ai${failure.calm ? '' : ' error'}`} role={failure.calm ? 'status' : 'alert'}>
              <span className="ai-mark" aria-hidden="true" />
              <div><p>{failure.text}</p>{failure.action && <button type="button" className="btn btn-sec" onClick={(e) => { failure.action!.run(); e.currentTarget.closest('main')!.querySelector('textarea')!.focus() }}>{failure.action.label}</button>}</div>
            </div>
          )}
        </div>
      </div>
      <p className="sr" role="status">{phase === 'working' ? '벤핏이 답하는 중' : phase === 'idle' && lines.at(-1)?.from === 'venfit' && !failure ? '답변 끝' : ''}</p>
      {phase !== 'closed' && (
        <div className="dock">
          <div className="dock-in">
            <Composer initial={unsentOf(me.empNo, conversationId)} onType={(text) => keepUnsent(me.empNo, id.current, text)} suggestions={fresh ? SUGGESTIONS[channel] : []} working={phase === 'working'} blocked={phase === 'loading' || phase === 'failed'} onSend={ask} onStop={() => running.current?.abort('stop')} />
            {!(fresh && channel === 'BUYER') && <p className="dock-note">{PROMISE[channel]}</p>}
          </div>
        </div>
      )}
    </main>
  )
}
