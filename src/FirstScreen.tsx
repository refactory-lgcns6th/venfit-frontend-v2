import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, apiPage, apiPart, goneOf, type ApiError } from './api'
import { AlertPanel } from './AlertPanel'
import { CodeMappings } from './CodeMappings'
import { whenOf } from './format'
import { holdsEnded, watchHolds } from './hold'
import { Home } from './Home'
import { IconChevronRight } from './Icons'
import { UnlinkedReplies } from './UnlinkedReplies'
import { missedOf, noteOf, requestItem, rowsOf, taskItem, type Briefing, type Item, type MyRequest, type PurchaseRequest, type Row } from './todo'

const FIRST = 5
const RECENT = 3

type Props = { empNo: string; name: string; panel?: string; onPanel: (key?: string) => void; onAsk: (text: string) => void; onSignedOut: () => void }
type State<T> = { rows: T[]; partial: boolean; missed?: string; asOf?: string }

// 첫 화면의 인사와 목록. 불러오기, 실패, 다시 불러오기는 두 역할이 같음
function useList<T>(what: string, read: (signal: AbortSignal) => Promise<State<T>>, onSignedOut: () => void, changes = 0 /* 바뀌면 다시 읽음 */) {
  const [data, setData] = useState<State<T>>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [barred, setBarred] = useState(false) // 다시 불러와도 볼 수 없음
  const running = useRef<AbortController>(undefined)
  const load = async () => {
    running.current?.abort()
    const { signal } = (running.current = new AbortController())
    setBusy(true)
    setError('')
    setBarred(false)
    try {
      setData(await read(signal))
    } catch (e) {
      if (signal.aborted) return
      if ((e as ApiError).code === 'AUTH_REQUIRED') return onSignedOut()
      const gone = goneOf(e as ApiError, what)
      if (gone) setData(undefined) // 앞서 본 업무를 가림
      setError(gone?.text ?? (e as ApiError).message)
      setBarred(!!gone && !gone.again)
    }
    setBusy(false)
  }
  useEffect(() => {
    void load()
    return () => running.current?.abort()
  }, [changes])
  return { data, busy, error, barred, load, running }
}

function List({ label, items, busy, error, barred, partial, missed, none, again, rest = 0, opened, onAsk, onDetail, onLoad, onMore }: {
  label: string; items: Item[]; busy: boolean; error: string; barred: boolean; partial: boolean; missed?: string; none: string
  again: boolean // 보이는 줄 가운데 읽지 못한 것이 있음
  rest?: number // 아직 보이지 않은 줄 수
  opened?: string // 상세를 연 구매요청
  onAsk: (text: string) => void; onDetail?: (request: string, button: HTMLElement) => void; onLoad: () => void; onMore?: () => void
}) {
  const box = useRef<HTMLElement>(null)
  const note = noteOf({ busy, error, partial, missed, count: items.length, none })
  // 누른 버튼이 사라져도 초점이 목록에 남음
  const press = (go: () => void) => () => { if (!busy) { box.current!.focus({ preventScroll: true }); go() } }
  const inside = box.current?.contains(document.activeElement) // 다른 탭에서 보류해 저절로 다시 읽을 때도 같음
  useLayoutEffect(() => { if (inside && document.activeElement === document.body) box.current!.focus({ preventScroll: true }) })
  return (
    <section className="todo enter" ref={box} tabIndex={-1} aria-label={label} aria-busy={busy}>
      {items.length > 0 && <h3>{label}</h3>}
      {items.length > 0 && (
        <ul>
          {items.map(({ id, title, pr, sub, action, ask, request }, i) => {
            const text = <span><b>{pr && <><span className="mono">{pr}</span> </>}{title}</b><span>{sub}</span></span>
            // 다시 불러와 줄이 밀려도 초점이 다른 할 일로 가지 않게 함. 같은 할 일이 둘이면 순서로 나눔
            return <li key={`${id} ${items.slice(0, i).filter((o) => o.id === id).length}`}>{ask ? <button type="button" className="todo-row" onClick={() => onAsk(ask)}>{text}<em>{action} <IconChevronRight /></em></button> : <div className="todo-row">{text}</div>}{request && <button type="button" className="link" aria-pressed={opened === request} aria-label={`${pr} 구매요청 상세`} onClick={(e) => onDetail!(request, e.currentTarget)}>상세</button>}</li>
          })}
        </ul>
      )}
      <div role="status">{note && <p className={error ? 'err' : 'note'}>{note}</p>}</div>
      {rest > 0 && <button type="button" className="btn btn-sec" aria-disabled={busy} onClick={press(onMore!)}>{rest}건 더 보기</button>}
      {!busy && !barred && (error || partial || again) && <button type="button" className="btn btn-sec" onClick={press(onLoad)}>다시 불러오기</button>}
    </section>
  )
}

// 구매 담당자(U-030)
export function BuyerHome({ empNo, name, panel, onPanel, onAsk, onSignedOut }: Props) {
  const [prs, setPrs] = useState<Record<string, PurchaseRequest | null>>({}) // 없으면 읽는 중, null이면 실패
  const [all, setAll] = useState(false)
  const [detail, setDetail] = useState('') // 상세를 연 구매요청
  const pressed = useRef<HTMLElement>(undefined) // 상세를 닫으면 돌아갈 버튼
  const idsOf = (rows: Row[]) => [...new Set(rows.map((r) => r.purchaseRequestId))]
  // 하나가 늦어도 목록은 먼저 보이게 도착하는 대로 채움
  // shortcut: 구매요청마다 U-021을 한 번씩 부름. U-030이 PR 번호와 품목명을 주면 없앰
  const readPrs = (ids: string[], signal: AbortSignal) => {
    for (const id of ids) {
      api<PurchaseRequest>('GET', `/purchase-requests/${encodeURIComponent(id)}`, { signal })
        .then((pr) => setPrs((old) => ({ ...old, [id]: pr })))
        .catch((e: ApiError) => {
          if (signal.aborted) return
          if (e.code === 'AUTH_REQUIRED') return onSignedOut()
          setPrs((old) => ({ ...old, [id]: null }))
        })
    }
  }
  const { data, busy, error, barred, load, running } = useList<Row>('할 일을', async (signal) => {
    const { data: b, partial, failed } = await apiPart<Briefing>('/briefing', { signal }).catch((e) => {
      // 읽는 중이던 구매요청은 앞에서 취소했으므로 계속 불러오는 중으로 두지 않음
      if (!signal.aborted) setPrs((old) => ({ ...Object.fromEntries(idsOf(shown).map((id) => [id, null])), ...old }))
      throw e
    })
    const rows = rowsOf(b)
    setPrs((old) => Object.fromEntries(Object.entries(old).filter(([, pr]) => pr))) // 읽어 둔 것은 새로 올 때까지 그대로 보임
    readPrs(idsOf(all ? rows : rows.slice(0, FIRST)), signal)
    return { rows, partial, missed: missedOf(failed), asOf: b.asOf }
  }, onSignedOut, useSyncExternalStore(watchHolds, holdsEnded))
  const rows = data?.rows ?? []
  const shown = all ? rows : rows.slice(0, FIRST)
  const showAll = () => {
    setAll(true)
    const asked = idsOf(shown)
    readPrs(idsOf(rows).filter((id) => !asked.includes(id)), running.current!.signal)
  }
  return (
    <>
      <Home name={name} text={rows.length && !data!.partial ? `오늘 볼 일이 ${rows.length}건 있어요` : '안녕하세요'} note={data?.asOf && `${whenOf(data.asOf)} 기준`} />
      <List label="내 차례" items={shown.map((r) => taskItem(r, prs[r.purchaseRequestId]))} none="지금 처리할 일이 없어요." {...{ busy, error, barred, onAsk }} partial={!!data?.partial} missed={data?.missed} again={shown.some((r) => prs[r.purchaseRequestId] !== undefined && !taskItem(r, prs[r.purchaseRequestId]).ask)} rest={rows.length - shown.length} onLoad={load} onMore={showAll}
        opened={panel === 'detail' ? detail : undefined} onDetail={(request, button) => { pressed.current = button; setDetail(request); onPanel('detail') }} />
      {panel === 'detail' && <AlertPanel key={detail} me={{ empNo, displayName: name }} detail={{ requestId: detail, lineIds: [] }} onClose={() => { onPanel(); (pressed.current!.isConnected ? pressed.current! : document.querySelector<HTMLElement>('.todo')!).focus() }} onSignedOut={onSignedOut} />}
      <UnlinkedReplies empNo={empNo} open={panel === 'reply'} onOpen={(open) => onPanel(open ? 'reply' : undefined)} onSignedOut={onSignedOut} />
      <CodeMappings open={panel === 'code'} onOpen={(open) => onPanel(open ? 'code' : undefined)} onSignedOut={onSignedOut} />
    </>
  )
}

// 요청자(U-020). 등록한 요청만 최근 순으로 옴
export function RequesterHome({ name, onAsk, onSignedOut }: Props) {
  const { data, busy, error, barred, load } = useList<MyRequest>('내 요청을', async (signal) => {
    const { items, partial } = await apiPage<MyRequest>('/purchase-requests?mine=true', { signal })
    return { rows: items.slice(0, RECENT), partial, asOf: items[0]?.asOf }
  }, onSignedOut)
  return (
    <>
      <Home name={name} text="어떤 품목이 필요하세요?" note={data?.asOf && `${whenOf(data.asOf)} 기준`} />
      <List label="최근 내 요청" items={(data?.rows ?? []).map((r) => requestItem(r))} none="아직 등록한 요청이 없어요." {...{ busy, error, barred, onAsk }} partial={!!data?.partial} again={false} onLoad={load} />
    </>
  )
}
