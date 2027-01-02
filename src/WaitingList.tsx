import { useEffect, useRef, useState, type ReactNode } from 'react'
import { apiPage, goneOf, type ApiError, type Gone } from './api'
import { IconChevronRight } from './Icons'
import { Panel } from './Panel'

type Page<T> = { items: T[]; nextCursor: string | null; partial: boolean }
export type Said = { text: string; error?: true }
export type OnSettled = (said: Said, keep?: true) => void // keep: 읽어 둔 목록을 남겨 다른 칸에서 고른 것을 지우지 않음

type Props<T> = {
  name: string // '연결할 회신'처럼 뒤에 을/이가 붙는 말
  ask: string
  noteOf: (items: T[], more: string) => string // more: 더 있으면 ' 넘게'
  path: string
  query?: Record<string, string>
  left: (item: T) => boolean // 이미 정한 것은 늦은 조회에 나와도 뺌
  pending: () => Iterable<Promise<Said | void>> // 첫 화면을 떠난 사이에도 이어지는 저장
  open: boolean
  onOpen: (open: boolean) => void
  onSignedOut: () => void
  children: (items: T[], onSettled: OnSettled) => ReactNode
}

// 담당자가 확인해야 하는 목록. 있을 때만 첫 화면에 한 줄로 보이고, 누르면 패널에서 처리함
export function WaitingList<T>({ name, ask, noteOf, path, query, left, pending, open, onOpen, onSignedOut, children }: Props<T>) {
  const [page, setPage] = useState<Page<T>>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState<Gone>() // 다시 읽는 동안에도 남겨 진행 중임을 보임
  const [said, setSaid] = useState<Said>() // 방금 처리한 것의 안내
  const running = useRef<AbortController>(undefined)
  const section = useRef<HTMLElement>(null)
  const row = useRef<HTMLButtonElement>(null)
  const top = useRef<HTMLDivElement>(null)

  const load = async (cursor?: string) => {
    running.current?.abort()
    const { signal } = (running.current = new AbortController())
    setBusy(true)
    try {
      const params = new URLSearchParams({ ...query, ...(cursor && { cursor }) })
      const next = await apiPage<T>(params.size ? `${path}?${params}` : path, { signal })
      setPage((old) => cursor && old ? { ...next, items: [...old.items, ...next.items], partial: old.partial || next.partial } : next)
      setFailed(undefined)
    } catch (e) {
      if (signal.aborted) return
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e as ApiError, `${name}을`)
      if (gone) setPage(undefined)
      setFailed(gone ?? { text: `${name}을 불러오지 못했어요. ${(e as ApiError).message}`, again: true })
    }
    setBusy(false)
  }
  useEffect(() => {
    let gone = false
    void load()
    for (const done of pending()) void done.then((said) => { if (gone) return; if (said) setSaid(said); void load() }) // 다녀오는 사이 끝난 저장을 반영함
    return () => { gone = true; running.current?.abort() }
  }, [])

  // 누른 버튼이 사라져도 초점이 남음
  const press = (at: HTMLElement, cursor?: string) => {
    if (busy) return
    at.focus({ preventScroll: true })
    setSaid(undefined)
    void load(cursor)
  }
  const settled: OnSettled = (said, keep) => {
    if (top.current?.parentElement!.contains(document.activeElement)) top.current.focus({ preventScroll: !keep }) // 저장하는 동안 패널을 닫았거나 채팅을 쓰고 있을 수 있음
    setSaid(said)
    if (!keep) setPage(undefined)
    void load()
  }
  const close = () => {
    onOpen(false)
    setSaid(undefined)
    ;(row.current ?? section.current!).focus({ preventScroll: true })
  }

  const items = (page?.items ?? []).filter(left)
  const again = (at: () => HTMLElement) => <button type="button" className="btn btn-sec" aria-disabled={busy} onClick={() => press(at())}>다시 불러오기</button>
  return (
    <>
      <section className="todo" ref={section} tabIndex={-1} aria-label={name}>
        {!!items.length && (
          <>
            <h3>{name}</h3>
            <ul>
              <li><button type="button" className="todo-row" ref={row} aria-pressed={open} onClick={() => onOpen(true)}>
                <span><b>{ask}</b><span>{noteOf(items, page!.nextCursor ? ' 넘게' : '')}</span></span><em>보기 <IconChevronRight /></em>
              </button></li>
            </ul>
          </>
        )}
        <div role="status">{(failed || page?.partial) && !items.length && (busy ? <p className="note">{name}을 불러오고 있어요.</p> : <p className="err">{failed?.text ?? `${name}을 모두 불러오지 못했어요.`}</p>)}</div>
        {(failed ? failed.again : page?.partial) && !items.length && again(() => section.current!)}
      </section>
      {open && (
        <Panel title={name} onClose={close}>
          <div role="status" className="panel-state" ref={top} tabIndex={-1}>{said && <p className={said.error && 'err'}>{said.text}</p>}</div>
          {!!items.length && children(items, settled)}
          {/* 목록이 길어도 누른 버튼 옆에서 보이게 아래에 둠 */}
          <div role="status" className="panel-state">
            {busy ? <p className="muted">{name}을 불러오고 있어요.</p> : failed && <p className="err">{failed.text}</p>}
            {!busy && page?.partial && <p className="muted">일부를 불러오지 못했어요. 빠진 것이 있을 수 있어요.</p>}
            {!busy && !failed && page && !items.length && !page.partial && <p className="muted">{name}이 없어요.</p>}
          </div>
          {failed?.again && !items.length || page?.partial ? again(() => top.current!) : page?.nextCursor && <button type="button" className="btn btn-sec" aria-disabled={busy} onClick={() => press(top.current!, page.nextCursor!)}>더 보기</button>}
        </Panel>
      )}
    </>
  )
}
