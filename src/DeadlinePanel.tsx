import { useEffect, useId, useRef, useState } from 'react'
import { api, type ApiError } from './api'
import type { Sync } from './nego'
import { Panel } from './Panel'
import { earliestDay, endOf, extendable, extended, quotedAny, type Rfq } from './rfq'
import { keyFor, unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'
import { changing, useQuoteSave } from './useQuoteSave'

type Action = 'EXTEND' | 'REVIEW_RECEIVED' | 'SEARCH_MORE'
type Draft = { action: Action; ids?: string[]; day: string; reason: string }
type Props = {
  empNo: string
  rfq: Rfq
  sync: Sync
  open: boolean // 끝난 업무이면 바꿀 수 없음
  onSearchMore?: () => boolean // 추가 후보를 찾을 수 있을 때만 있음. 찾기 시작했는지 줌
  onChanged: () => void
  onLeave: () => void // 초점을 되돌리지 않고 닫음
  onClose: () => void
  onSignedOut: () => void
}

const REFUSED: Record<string, string> = {
  INVALID_DUE_DATE: '새 회신 기한은 지금과 고른 업체의 기한보다 뒤여야 해요. 지금 기한을 확인해 주세요.',
  VENDOR_NOT_ELIGIBLE: '고른 업체 중에 이미 끝난 곳이 있어 기한을 바꾸지 않았어요. 업체별 상태를 확인해 주세요.',
  ALREADY_SELECTED: '이미 업체를 선정한 품목이라 회신 기한을 바꿀 수 없어요.',
}
const TARGET = { it: '이 견적요청을', its: '견적요청의', refusedOf: ({ code, message }: Pick<ApiError, 'code' | 'message'>) => REFUSED[code] ?? message }
const EMPTY: Draft = { action: 'EXTEND', day: '', reason: '' }

const keys = new Map<string, string>() // 응답을 못 받으면 같은 키로 다시 보냄
const sent = new Map<string, { ids: string[]; to: string }>() // 늘렸는지 모르는 기한. 패널을 닫았다 열어도 다시 읽은 기한으로 앎

const pathOf = ({ rfqId }: Rfq) => `/rfqs/${encodeURIComponent(rfqId)}/deadline-decisions`

// U-063. 기한을 늘리거나, 기한이 지난 업체를 더 기다리지 않고 진행할 방법을 정함. 업체에는 알리지 않음
export function DeadlinePanel(props: Props) {
  const { rfq, sync, onChanged, onClose } = props
  const [before, setBefore] = useState(() => changing.get(pathOf(rfq))) // 저장하는 동안 닫았다 다시 연 패널
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => void before?.then(() => setBefore(undefined)), [])
  return (
    <Panel title="회신 기한" onClose={onClose}>
      <div ref={top} className="panel-state" tabIndex={-1} role="status">
        {before && <p className="muted">저장하고 있어요.</p>}
        {sync === 'failed' && <p className="err">최신 회신 기한을 불러오지 못했어요.</p>}
      </div>
      {sync === 'failed' && <button type="button" className="btn btn-sec" onClick={() => { top.current!.focus({ preventScroll: true }); onChanged() }}>다시 확인</button>}
      {!before && <DeadlineForm {...props} />}
    </Panel>
  )
}

function DeadlineForm({ empNo, rfq, sync, open, onSearchMore, onChanged, onLeave, onSignedOut }: Props) {
  const path = pathOf(rfq)
  const [draft, setDraft] = useState<Draft>(() => JSON.parse(unsentOf(empNo, path) || 'null') ?? EMPTY) // 닫기 전에 쓰던 값
  const [gone, setGone] = useState<string>()
  const { box, saving, status, said, save, say } = useQuoteSave(path, open, { onChanged, onGone: setGone, onSignedOut }, TARGET)
  const search = useRef(onSearchMore) // 저장하는 사이 다른 추천을 시작했을 수 있음
  search.current = onSearchMore
  const id = useId()

  const all = extendable(rfq)
  const overdue = all.filter((v) => v.overdue)
  const choices: { action: Action; name: string; note: string; blocked?: string | false }[] = [
    { action: 'EXTEND', name: '회신 기한 늘리기', note: '고른 업체의 회신을 더 기다려요.' },
    { action: 'REVIEW_RECEIVED', name: '받은 견적으로 진행하기', note: '고른 업체를 더 기다리지 않고 견적을 비교해요.', blocked: !quotedAny(rfq) && '아직 견적서를 보낸 업체가 없어요.' },
    { action: 'SEARCH_MORE', name: '추가 후보 찾기', note: '같은 조건에서 아직 추천하지 않은 업체를 찾아요.', blocked: !onSearchMore && '지금은 추가 후보를 찾을 수 없어요. 이유는 추천 업체 카드에서 확인해 주세요.' },
  ]
  const { action, name } = (overdue.length && choices.find((c) => c.action === draft.action && (!c.blocked || saving))) || choices[0] // 다시 읽은 뒤 고를 수 없게 됐으면 처음으로 돌아감
  const extending = action === 'EXTEND'
  const vendors = extending ? all : overdue
  const picked = draft.ids ?? vendors.filter((v) => v.overdue || vendors.length === 1).map((v) => v.rfqVendorId)
  const chosen = vendors.filter((v) => picked.includes(v.rfqVendorId))
  const fresh = sync === 'done'

  const change = (next: Draft) => {
    setDraft(next)
    keepUnsent(empNo, path, next === EMPTY ? '' : JSON.stringify(next))
  }
  const edit = (next: Partial<Draft>) => change({ ...draft, ids: picked, ...next }) // 쓰는 사이 기한이 지난 업체가 저절로 골라지지 않게 함
  const done = (count: number) => {
    sent.delete(path)
    change(EMPTY)
    return `${count}곳의 회신 기한을 늘렸어요. 업체에는 따로 알려 주세요.`
  }
  useEffect(() => { // 응답을 받지 못했어도 다시 읽은 기한으로 늘어난 것을 알 수 있음
    const last = sent.get(path)
    if (!saving && fresh && last && extended(rfq, last)) say(done(last.ids.length))
  }, [rfq, saving, fresh])

  const submit = () => {
    const ids = chosen.map((v) => v.rfqVendorId)
    const body = { action, rfqVendorIds: ids, ...(extending && { newDeadlineAt: endOf(draft.day) }), reason: draft.reason.trim() }
    const about = empNo + path + JSON.stringify(body)
    if (extending) sent.set(path, { ids, to: endOf(draft.day) })
    save(() => api('POST', path, { body, idempotencyKey: keyFor(keys, about) }).then(() => keys.delete(about), (e: ApiError) => {
      if (!unsure(e)) sent.delete(path) // 늘리지 않은 것이 확실함
      throw e
    }), '회신 기한을', extending ? '회신 기한을 늘렸는지 확인하지 못했어요. 업체별 기한을 확인하고, 그대로면 다시 눌러 주세요.' : '결정이 저장됐는지 확인하지 못했어요. 다시 눌러도 한 번만 저장돼요.', () => {
      if (extending) return done(ids.length)
      change(EMPTY)
      if (action === 'REVIEW_RECEIVED') return '받은 견적으로 진행하기로 했어요. 추천 업체 카드에서 견적 비교하기를 눌러 주세요.'
      // 패널을 닫았거나 다른 칸에 쓰고 있으면 저절로 찾지 않음. 초점을 빼앗거나, 카드에서 누른 것과 겹쳐 두 번 찾을 수 있음
      const now = document.activeElement
      if (!box.current || (now?.matches('input, textarea, select, .composer *') && !box.current.contains(now)) || !search.current?.()) return '추가 후보를 찾기로 정했어요. 아직 찾지 않았으면 추천 업체 카드에서 추가 후보 찾기를 눌러 주세요.'
      onLeave()
      return '추가 후보를 찾고 있어요.'
    })
  }

  return (
    <section className="panel-part" ref={box} tabIndex={-1} aria-label="회신 기한 정하기">
      {status}
      {gone && gone !== said && <p className="err">{gone}</p>}
      {!open && <p>이 업무에서는 이제 회신 기한을 바꿀 수 없어요.</p>}
      {open && !all.length && <p>회신 기한을 바꿀 수 있는 업체가 없어요.</p>}
      {open && !gone && !!all.length && (
        <form className="link-form" aria-label="회신 기한" onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault() /* 쓰다가 저장되지 않게 함 */ }} onSubmit={(e) => { e.preventDefault(); if (fresh && !saving) submit() }}>
          {!!overdue.length && (
            <fieldset disabled={saving}>
              <legend>회신 기한이 지난 업체가 있어요. 어떻게 할까요?</legend>
              {choices.map((c) => (
                <label className="choice" key={c.action}>
                  <input className="chk" type="radio" name={id} checked={action === c.action} disabled={!!c.blocked} onChange={() => { edit({ action: c.action }); say() }} />
                  <span>{c.name}<span className="muted">{c.blocked || c.note}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          <fieldset disabled={saving}>
            <legend>{extending ? '기한을 늘릴 업체' : '더 기다리지 않을 업체'}</legend>
            {vendors.map((v) => (
              <label className="choice" key={v.rfqVendorId}>
                <input className="chk" type="checkbox" checked={picked.includes(v.rfqVendorId)} onChange={(e) => edit({ ids: e.target.checked ? [...picked, v.rfqVendorId] : picked.filter((x) => x !== v.rfqVendorId) })} />
                <span>{v.name}<span className="muted">{v.text}</span></span>
              </label>
            ))}
          </fieldset>
          {extending && (
            <div className="field">
              <label htmlFor={id + 'day'}>새 회신 기한</label>
              <input id={id + 'day'} type="date" required min={earliestDay(chosen.map((v) => v.deadline))} max="9999-12-31" value={draft.day} readOnly={saving} onChange={(e) => edit({ day: e.target.value })} />
            </div>
          )}
          <div className="field">
            <label htmlFor={id + 'why'}>사유</label>
            <input id={id + 'why'} required maxLength={500} autoComplete="off" value={draft.reason} readOnly={saving} onChange={(e) => edit({ reason: e.target.value })} />
          </div>
          <p className="muted">{extending && '고른 날이 끝날 때까지로 바뀌고, 줄일 수는 없어요. '}업체에 안내 메일은 나가지 않아요.</p>
          <button type="submit" className="btn btn-pri" disabled={saving || !chosen.length || !draft.reason.trim()} aria-disabled={!fresh}>{extending && chosen.length ? `${chosen.length}곳 기한 늘리기` : name}</button>
        </form>
      )}
    </section>
  )
}
