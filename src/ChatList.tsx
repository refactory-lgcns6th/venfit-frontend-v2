import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { apiPage, goneOf, type ApiError } from './api'
import { isDone, linkOf, merge, newRow, noteOf, paramsOf, prOf, refreshed, titleOf, type ConversationSummary, type Query } from './conversations'
import { whenOf } from './format'

// 품목명은 포함, 나머지는 정확히 일치. 서버가 조건을 모두 충족하는 것만 찾아 한 번에 하나만 씀
const FIELDS = { itemName: '품목명', itemCode: '품목코드', prNo: 'PR 번호' }

type Props = {
  currentId?: string
  createdId?: string // 방금 만든 대화. 다시 조회하지 않고 목록에 바로 넣음
  turns: number // 답변이 끝나거나 끊길 때마다 늘어남
  onInfo: (conversationId: string, info: ConversationSummary | string) => void // 보고 있는 대화의 정보. 글이면 알지 못하는 까닭
  onOpen: (conversationId: string) => void
  onSignedOut: () => void
}

export function ChatList({ currentId, createdId, turns, onInfo, onOpen, onSignedOut }: Props) {
  const [list, setList] = useState<ConversationSummary[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [partial, setPartial] = useState(false)
  const [phase, setPhase] = useState<'loading' | 'idle' | 'failed'>('loading')
  const [error, setError] = useState('')
  const [query, setQuery] = useState<Query>(null)
  const [field, setField] = useState<keyof typeof FIELDS>('itemName')
  const [text, setText] = useState('')
  const running = useRef<AbortController>(undefined)

  const loaded = useRef(false) // 지금 조건의 첫 쪽을 받았는지
  const created = useRef<ConversationSummary[]>([]) // 만들기 전에 떠난 조회 결과가 늦게 와도 지워지지 않게 함
  const told = useRef<string>(undefined) // 정보를 알린 대화. 목록에 없는 대화를 여러 번 찾지 않게 함
  const box = useRef<HTMLDivElement>(null)

  // 버튼이 사라져도 초점이 목록에 남음
  const keepFocus = () => { if (document.activeElement?.matches('.side-btn')) box.current!.focus() }
  // 서버가 돌려준 대화는 더 이상 임시 행이 필요 없음
  const seen = (items: ConversationSummary[]) => { created.current = created.current.filter((c) => !items.some((i) => i.conversationId === c.conversationId)) }

  const load = async (q: Query, more = false) => {
    running.current?.abort()
    const { signal } = (running.current = new AbortController())
    if (!more) { loaded.current = false; setList(q ? [] : created.current); setCursor(null); setPartial(false) }
    setQuery(q)
    setPhase('loading')
    try {
      const page = await apiPage<ConversationSummary>(`/chat/sessions?${paramsOf(q, more ? cursor : null)}`, { signal })
      loaded.current = true
      seen(page.items)
      const kept = q ? [] : created.current
      setList((old) => merge(page.items, more ? old : kept))
      if (!page.nextCursor) keepFocus()
      setCursor(page.nextCursor)
      setPartial((p) => page.partial || (more && p))
      setPhase('idle')
    } catch (e) {
      if (signal.aborted) return
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      keepFocus()
      setError((e as ApiError).message)
      setPhase('failed')
    }
  }

  // 답변이 끝나면 첫 쪽만 조용히 다시 받음. 실패해도 보던 목록은 그대로 둠
  const refresh = async () => {
    if (!loaded.current && !query) return load(null)
    const { signal } = running.current!
    try {
      const page = await apiPage<ConversationSummary>('/chat/sessions?', { signal })
      seen(page.items)
      setList((old) => refreshed(page.items, old, !!query))
      const now = page.items.find((c) => c.conversationId === currentId)
      if (now) onInfo(now.conversationId, now) // 찾는 중이면 목록에 없을 수 있음
      if (!query) setPartial((p) => p || page.partial)
    } catch (e) {
      if (!signal.aborted && (e as ApiError).code === 'AUTH_REQUIRED') onSignedOut()
    }
  }

  useEffect(() => {
    void load(null)
    return () => running.current?.abort()
  }, [])
  useEffect(() => {
    if (turns) void refresh()
  }, [turns])
  useEffect(() => {
    if (!createdId) return
    const row = newRow(createdId)
    created.current = merge([row], created.current)
    if (!query) setList((old) => merge([row], old))
  }, [createdId])

  // 찾는 중이거나 첫 쪽보다 오래된 대화는 목록에 없어 한 번 따로 찾음
  // shortcut: 최근 100개까지만 찾음. U-004가 PR 번호를 주면 그것으로 바꿈
  const current = list.find((c) => c.conversationId === currentId)
  useEffect(() => {
    if (current) {
      told.current = currentId
      return onInfo(current.conversationId, current)
    }
    if (!currentId || phase === 'loading' || told.current === currentId) return
    const stop = new AbortController()
    apiPage<ConversationSummary>('/chat/sessions?limit=100', { signal: stop.signal }).then(
      ({ items }) => {
        told.current = currentId
        onInfo(currentId, items.find((c) => c.conversationId === currentId) ?? '목록에서 이 대화를 찾지 못했어요. 대화 찾기에서 품목명이나 PR 번호로 찾아 주세요.')
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        onInfo(currentId, goneOf(e, '대화 정보를')?.text ?? '대화 정보를 불러오지 못했어요. 새로 고침해 주세요.')
      },
    )
    return () => stop.abort()
  }, [current, currentId, phase])

  const search = (e: FormEvent) => {
    e.preventDefault()
    void load(text.trim() ? { field, text: text.trim() } : null)
  }
  // 새 탭으로 열기는 브라우저에 맡김
  const follow = (id: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault()
    onOpen(id)
  }

  const note = noteOf({ phase, count: list.length, partial, searching: !!query, error })
  const unsure = partial && phase === 'idle'
  const groups = [{ label: '진행 중', rows: list.filter((c) => !isDone(c)) }, { label: '끝남', rows: list.filter(isDone) }]
  return (
    <>
      <form className="find" role="search" onSubmit={search}>
        <select aria-label="찾을 항목" value={field} onChange={(e) => setField(e.target.value as keyof typeof FIELDS)}>
          {Object.entries(FIELDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <input
          type="search"
          aria-label={`대화 찾기: ${FIELDS[field]}`}
          placeholder="대화 찾기"
          value={text}
          onChange={(e) => { setText(e.target.value); if (!e.target.value && query) void load(null) }}
        />
      </form>
      <div className="side-scroll" ref={box} tabIndex={-1} aria-busy={phase === 'loading'}>
        {groups.map(({ label, rows }) => rows.length > 0 && (
          <section key={label} className="group" aria-label={label}>
            <h3>{label}</h3>
            {rows.map((c) => (
              <a key={c.conversationId} className="conv" href={`/chat/${encodeURIComponent(c.conversationId)}`} aria-current={c.conversationId === currentId ? 'page' : undefined} onClick={follow(c.conversationId)}>
                <span className="conv-title">{titleOf(c)}</span>
                <span className="conv-sub">{prOf(c) && <><span className="mono">{prOf(c)}</span> · </>}{linkOf(c) && `${linkOf(c)} · `}{whenOf(c.lastActiveAt)}</span>
              </a>
            ))}
          </section>
        ))}
        <div role="status">
          {note && <p className="side-note">{note}</p>}
        </div>
        {(unsure || phase === 'failed') && <button type="button" className="side-btn" onClick={() => { box.current!.focus(); void load(query) }}>다시 불러오기</button>}
        {cursor && phase !== 'failed' && <button type="button" className="side-btn" aria-disabled={phase === 'loading'} onClick={() => { if (phase !== 'loading') void load(query, true) }}>더 보기</button>}
      </div>
    </>
  )
}
