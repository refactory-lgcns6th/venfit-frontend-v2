import { useEffect, useRef, useState } from 'react'
import { api, apiPage, type ApiError, type Conversation } from './api'
import { type ConversationSummary } from './conversations'
import { whenOf } from './format'
import { IconBell } from './Icons'
import { cursorAfter, KINDS, lineOf, manyOf, merge, noteOf, resultOf, searchOf, stack, titleOf, type Aim, type AlertDetail, type Notification } from './notifications'
import { isBusy } from './Panel'

const RETRY = 10_000
const TOAST = 7_000

// 구매 담당자 알림(U-031~U-033). 새 알림은 오른쪽 위에 잠깐 띄우고 목록에 남김
export function NotificationPanel({ onChoose, onOpen, onDetail, onSignedOut }: {
  onChoose: () => void // 앞 알림이 기다리던 견적은 열지 않음
  onOpen: (conversationId: string, aim?: Aim) => void
  onDetail: (detail: AlertDetail) => void // 보던 대화 옆에 엶
  onSignedOut: () => void
}) {
  const [list, setList] = useState<Notification[]>([])
  const [toasts, setToasts] = useState<Notification[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [moreUnread, setMoreUnread] = useState(false)
  const [phase, setPhase] = useState<'loading' | 'idle' | 'failed'>('loading')
  const [gap, setGap] = useState<string | null>(null) // 일부만 받은 쪽의 cursor. 첫 쪽은 ''
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState<string[]>([])
  const known = useRef(new Set<string>()) // 이미 받아 다시 띄우지 않을 알림
  const whole = useRef(new Set<string>()) // 온전히 받은 쪽의 알림. 일부만 받은 쪽은 사이가 비어 있을 수 있음
  const ready = useRef(false) // 첫 쪽을 온전히 받기 전의 알림은 새 알림으로 띄우지 않음
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const corner = useRef<HTMLDivElement>(null)
  const mounted = useRef<AbortController>(undefined)
  const finding = useRef<AbortController>(undefined)

  const messageOf = (e: unknown) => {
    if ((e as ApiError).code === 'AUTH_REQUIRED') onSignedOut()
    return (e as ApiError).message
  }
  // 읽거나 누르려는 동안에는 지우지 않음
  const held = () => !!corner.current?.matches(':hover, :focus-within')
  const expire = (remove: () => void, after = TOAST) => {
    setTimeout(() => held() ? expire(remove, 1000) : remove(), after)
  }

  const load = async (after = '') => {
    const { signal } = mounted.current!
    const read = (query: Record<string, string>) => apiPage<Notification>(`/notifications?${new URLSearchParams(query)}`, { signal })
    try {
      // 오래된 쪽에만 읽지 않은 알림이 있어도 수가 맞게 따로 받음
      const [page, unread] = await Promise.all([read(after ? { cursor: after } : {}), after ? null : read({ unreadOnly: 'true' })])
      const partial = page.partial || !!unread?.partial
      const fresh = page.items.filter((n) => !known.current.has(n.notificationId))
      if (ready.current && !after) {
        const shown = fresh.filter((n) => !n.readAt)
        const keep = held()
        setToasts((all) => stack(all, shown, keep))
        expire(() => setToasts((all) => all.filter((n) => !shown.includes(n))))
      }
      if (!partial) {
        const joined = page.items.some((n) => whole.current.has(n.notificationId))
        setCursor((old) => cursorAfter(old, after, page.nextCursor, joined))
        for (const n of page.items) whole.current.add(n.notificationId)
        ready.current = true
      }
      if (unread) setMoreUnread(!!unread.nextCursor)
      for (const n of page.items) known.current.add(n.notificationId)
      setList((old) => merge([...page.items, ...(unread?.items ?? [])], old))
      setGap((old) => partial ? after : old === after ? null : old)
      setPhase('idle')
    } catch (e) {
      if (signal.aborted) return
      messageOf(e)
      setPhase('failed')
    }
  }
  const press = async (after = '') => {
    if (busy) return
    panel.current!.focus({ preventScroll: true }) // 누른 버튼이 사라져도 초점이 목록에 남음
    setBusy(true)
    await load(after)
    setBusy(false)
  }

  useEffect(() => {
    mounted.current = new AbortController()
    let stream: EventSource
    let retry: ReturnType<typeof setTimeout>
    // 끊긴 동안 온 알림도 함께 받도록 연결과 이벤트 수신 때 목록을 다시 읽음
    const again = () => void load()
    const connect = () => {
      stream = new EventSource('/api/v1/notifications/stream')
      stream.onopen = again
      for (const kind of Object.keys(KINDS)) stream.addEventListener(kind, again)
      stream.onerror = () => {
        if (stream.readyState !== EventSource.CLOSED) return // 브라우저가 알아서 다시 이음
        again() // 로그인이 끝난 것인지는 여기서 알 수 있음
        retry = setTimeout(connect, RETRY)
      }
    }
    again()
    connect()
    return () => {
      mounted.current!.abort()
      finding.current?.abort()
      stream.close()
      clearTimeout(retry)
    }
  }, [])

  // 목록이 닫혀 있으면 안내도 오른쪽 위에 잠깐 띄움
  useEffect(() => {
    if (!open && notes.length) expire(() => setNotes((now) => now === notes ? [] : now))
  }, [open, notes])

  const choose = (n: Notification) => {
    finding.current?.abort()
    onChoose()
    setNotes([])
    setToasts((all) => all.filter((t) => t.notificationId !== n.notificationId))
    if (!n.readAt) {
      const { signal } = mounted.current!
      api<{ readAt: string }>('POST', `/notifications/${encodeURIComponent(n.notificationId)}/read`, { body: {}, signal })
        .then(({ readAt }) => setList((all) => all.map((x) => x.notificationId === n.notificationId ? { ...x, readAt } : x)))
        .catch((e) => { if (!signal.aborted) setNotes((all) => [...all, `읽음으로 바꾸지 못했어요. ${messageOf(e)}`]) })
    }
    void find(n)
  }
  const show = (detail: AlertDetail) => {
    panel.current!.hidePopover()
    onDetail(detail)
  }
  // 알림에 대화 ID가 없어 PR 번호와 품목으로 찾음. 찾는 동안 목록을 닫거나 창이나 패널을 열거나 다른 화면으로 가면 그만둠
  const find = async (n: Notification) => {
    const { signal } = (finding.current = new AbortController())
    if (!n.purchaseRequestId) return
    const many = manyOf(n)
    if (many) return show(many)
    const here = location.pathname
    const opened = document.querySelector('.panel')
    const lineId = lineOf(n)
    const left = () => {
      const panel = document.querySelector('.panel')
      return signal.aborted || location.pathname !== here || !!document.querySelector('dialog[open]') || (!!panel && (panel !== opened || (panel.contains(document.activeElement) && isBusy())))
    }
    try {
      const pr = await api<Parameters<typeof searchOf>[1]>('GET', `/purchase-requests/${encodeURIComponent(n.purchaseRequestId)}`, { signal })
      const page = await apiPage<ConversationSummary>(`/chat/sessions?${new URLSearchParams(searchOf(lineId, pr))}`, { signal })
      const reads = page.items.length > 1 && lineId ? await Promise.allSettled(page.items.map((c) => api<Conversation>('GET', `/chat/sessions/${encodeURIComponent(c.conversationId)}`, { signal }))) : []
      if (left()) return
      const result = resultOf(pr.erpPrNo, lineId, page, reads, n.targetRef?.draftId)
      if ('note' in result) return setNotes((all) => [...all, result.note])
      if (!('open' in result)) return show(result.detail)
      const quoteId = n.targetRef?.quoteId
      const aim = quoteId && await api<Aim>('GET', `/quotes/${encodeURIComponent(quoteId)}`, { signal }).then(({ rfqVendorId }) => ({ quoteId, rfqVendorId }), (e) => {
        const message = messageOf(e)
        if (!left()) setNotes((all) => [...all, `견적을 열지 못했어요. ${message}`]) // 대화는 엶
      })
      if (left()) return
      panel.current!.hidePopover()
      if (!isBusy()) (document.activeElement as HTMLElement | null)?.blur() // 새로 연 대화의 입력창이 초점을 받음
      onOpen(result.open, aim || undefined)
      if (!isBusy()) document.querySelector<HTMLElement>('.dock textarea')?.focus() // 이미 보던 대화면 새로 그리지 않음
      if (result.detail) show(result.detail)
    } catch (e) {
      if (signal.aborted) return
      const message = messageOf(e)
      if (!left()) setNotes((all) => [...all, `대화를 찾지 못했어요. ${message}`])
    }
  }

  const note = noteOf(phase, list.length, gap)
  const unread = list.filter((n) => !n.readAt).length
  return (
    <>
      <button type="button" className="new-btn alert-btn" popoverTarget="alerts" ref={button}><IconBell /> 알림{unread > 0 && <span className="count">{unread}{moreUnread && cursor && '+'}<span className="sr">건 읽지 않음</span></span>}</button>
      <div id="alerts" className="alerts" popover="auto" ref={panel} tabIndex={-1} role="dialog" aria-label="알림" onBeforeToggle={(e) => {
        if (e.newState === 'closed') finding.current?.abort() // 토스트를 누르면 목록이 닫힌 뒤 새로 찾기 시작하므로 그보다 먼저 끊음
      }} onToggle={(e) => {
        setOpen(e.newState === 'open')
        if (e.newState === 'open') setNotes([])
      }}>
        <h2>알림</h2>
        <ul>
          {list.map((n) => (
            <li key={n.notificationId}>
              <button type="button" className={n.readAt ? 'read' : undefined} onClick={() => choose(n)}>
                <b>{titleOf(n)}{!n.readAt && <span className="sr"> 읽지 않음</span>}</b>
                <span>{n.message}</span>
                <small>{whenOf(n.createdAt)}</small>
              </button>
            </li>
          ))}
        </ul>
        <div role="status">
          {note && <p>{note}</p>}
          {open && notes.map((text) => <p key={text}>{text}</p>)}
        </div>
        {phase === 'failed' || gap !== null
          ? <button type="button" className="btn btn-sec" aria-disabled={busy} onClick={() => void press(gap ?? '')}>다시 불러오기</button>
          : cursor && <button type="button" className="btn btn-sec" aria-disabled={busy} onClick={() => void press(cursor)}>더 보기</button>}
      </div>
      <div className="toasts" role="status" ref={corner}>
        {!open && notes.map((text) => <button key={text} type="button" className="toast" onClick={() => { button.current!.focus(); setNotes([]) }}><span>{text}<span className="sr"> 닫기</span></span></button>)}
        {toasts.map((n) => <button key={n.notificationId} type="button" className="toast" onClick={() => {
          button.current!.focus()
          choose(n)
        }}><span className="ai-mark" aria-hidden="true" /><span><b>{titleOf(n)}</b>{n.message}</span></button>)}
      </div>
    </>
  )
}
