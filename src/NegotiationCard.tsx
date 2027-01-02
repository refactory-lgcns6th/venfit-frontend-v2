import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Card } from './Card'
import { proposedOf, rejectedOf, vendorsOf, type Sync, type Targets } from './nego'
import type { jobOf, Rfq } from './rfq'
import { TargetPanel } from './TargetPanel'
import { keepUnsent, unsentOf } from './unsent'
import { useTask } from './useTask'

const HALTED = 'AI가 목표를 제안하지 못했어요. 협상 목표에서 직접 넣을 수 있어요.'

// 협상 메일 초안을 쓰는 작업. 패널을 닫아도 이어지게 RecommendCard가 가짐
export type Mailing = ReturnType<typeof jobOf> & { recheck: () => void; forget: () => void; leave: () => void; start: (rfqVendorId: string, versionId: string) => void }

type Props = {
  empNo: string
  lineId: string
  comparisonId: string
  ready: string[] // 유효한 견적이 있는 업체
  rfq?: Rfq | null
  sync: Sync
  locked: boolean
  waiting: boolean // 비교표를 다시 계산하거나 업체를 선정하는 중
  held: boolean // 보류 중
  isHeld: () => Promise<boolean>
  mailing: Mailing
  panel?: string
  onPanel: (key?: string) => void
  onStay: () => void
  onChanged: () => void // 업체의 협상 상태가 바뀌었을 수 있음
  onRefused: (code: string) => void
  onSignedOut: () => void
}

// 협상할 업체를 골라 목표를 제안받음(U-075). 접수되면 서버가 바로 협상 중으로 바꾸고 빈 목표를 만들어, 제안을 기다리지 않고 직접 넣을 수 있음
export function NegotiationCard({ empNo, lineId, comparisonId, ready, rfq, sync, locked, waiting, held, isHeld, mailing, panel, onPanel, onStay, onChanged, onRefused, onSignedOut }: Props) {
  const path = `/purchase-request-lines/${encodeURIComponent(lineId)}/negotiation-targets`
  const [picked, setPicked] = useState<string[]>(() => JSON.parse(unsentOf(empNo, path) || '[]')) // 아직 요청하지 않은 업체
  const [changes, setChanges] = useState(0) // 협상 목표가 바뀌었을 수 있을 때마다 늘어남
  const box = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement>(null)
  const pick = (ids: string[]) => {
    setPicked(ids)
    keepUnsent(empNo, path, ids.length ? JSON.stringify(ids) : '')
  }
  const changed = () => {
    setChanges((n) => n + 1)
    onChanged()
  }

  const ask = useTask<string[]>(path, {
    unsure: 'AI가 목표를 다 제안했는지 확인하지 못했어요. 협상 목표에서 직접 확인해 주세요.',
    halted: HALTED,
    refusedOf: (e) => {
      onRefused(e.code)
      return rejectedOf(e)
    },
    onAccepted: () => {
      pick([])
      changed()
    },
    onEnd: changed,
    onSignedOut, isHeld,
    hasResult: async (ids) => (await Promise.all(ids.map((id) => api<Targets>('GET', `/rfq-vendors/${encodeURIComponent(id)}/negotiation-targets`, { signal: AbortSignal.timeout(10_000) })))).every(({ versions }) => !!versions[0] && proposedOf(versions[0])),
  })
  const paused = !!ask.stuck?.paused
  useEffect(() => { if (paused) onChanged() }, [paused]) // 다른 곳에서 보류했으면 아직 모름
  useEffect(() => { if (sync === 'done' && (ask.stuck?.taken || (paused && !held))) ask.recheck() }, [rfq, sync]) // 재개했거나, 이어받은 작업이 제안했을 수 있음

  const mailFailed = !!mailing.note?.error
  useEffect(() => { if (mailFailed) setChanges((n) => n + 1) }, [mailFailed]) // 목표가 바뀌어 거절됐을 수 있음

  const vendors = vendorsOf(rfq)
  const talking = vendors.filter((v) => v.negotiating)
  const open = ready.flatMap((id) => vendors.find((v) => v.rfqVendorId === id && !v.negotiating) ?? []) // 비교표와 같은 순서
  const chosen = open.filter((v) => picked.includes(v.rfqVendorId))
  const keyOf = (rfqVendorId: string) => `target-${rfqVendorId}`
  const shown = vendors.find((v) => keyOf(v.rfqVendorId) === panel)
  useEffect(() => { if (panel?.startsWith('target-') && !shown) onPanel() }, [panel, shown])
  // 제안을 기다리다 협상을 모두 끝냈으면 더 알리지 않음. 접수되지 않은 까닭은 알림
  const asking = !!ask.task && (!ask.task.taskRunId || !!talking.length || sync !== 'done')
  const stuck = talking.length || !(ask.task?.taskRunId || ask.stuck?.text === HALTED) ? ask.stuck : undefined
  const waitsHold = held && (!ask.stuck || paused) // 접수한 뒤 바로 보류하면 작업이 시작되지 않고 기다림
  const failed = sync === 'failed'
  if (!shown && !talking.length && (locked || !(open.length || asking || stuck))) return null
  return (
    <Card title="협상" box={box} linked={!!shown}>
      <div className="card-body">
        <div role="status">
          {failed && <p className="err">협상 상태를 불러오지 못했어요.</p>}
          {asking && (!stuck || waitsHold) && <p>{waitsHold ? '보류 중이에요. 재개하면 AI가 협상 목표를 이어서 제안해요. 지금 직접 넣어도 돼요.' : `AI가 ${ask.task!.about.length}곳의 협상 목표를 제안하고 있어요. 기다리지 않고 직접 넣어도 돼요.`}</p>}
          {stuck && !waitsHold && <p className="err">{stuck.text}</p>}
          {!!talking.length && !locked && <p>협상이 끝나야 최종 검토를 진행할 수 있어요.</p>}
        </div>
      </div>
      {!!talking.length && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>협상 중인 업체</th><th><span className="sr">협상 목표</span></th></tr></thead>
            <tbody>
              {talking.map((v) => (
                <tr key={v.rfqVendorId} className={`click${v.rfqVendorId === shown?.rfqVendorId ? ' on' : ''}`} onClick={(e) => { opener.current = e.currentTarget.querySelector('.link'); onPanel(keyOf(v.rfqVendorId)) }}>
                  <th scope="row" className="vname"><b>{v.name}</b></th>
                  <td className="r"><button type="button" className="link" aria-pressed={v.rfqVendorId === shown?.rfqVendorId} aria-label={`${v.name} 협상 목표 보기`}>협상 목표</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!locked && !!open.length && !asking && !failed && (
        <form className="card-form" aria-label="협상할 업체 고르기" onSubmit={(e) => {
          e.preventDefault()
          if (sync !== 'done' || !chosen.length) return
          onStay()
          box.current!.focus({ preventScroll: true }) // 접수하는 동안 누른 버튼이 사라짐
          const ids = chosen.map((v) => v.rfqVendorId)
          ask.start({ rfqVendorIds: ids, quoteComparisonId: comparisonId }, ids)
        }}>
          <fieldset>
            <legend>협상할 업체</legend>
            {open.map((v) => <label className="pick" key={v.rfqVendorId}><input className="chk" type="checkbox" checked={picked.includes(v.rfqVendorId)} onChange={(e) => pick(e.target.checked ? [...picked, v.rfqVendorId] : picked.filter((x) => x !== v.rfqVendorId))} />{v.name}</label>)}
          </fieldset>
          <button type="submit" className="btn btn-sec" disabled={waiting || !chosen.length} aria-disabled={sync !== 'done'}>협상 목표 제안받기</button>
        </form>
      )}
      {(failed || stuck?.recheck) && <div className="card-foot"><button type="button" className="btn btn-sec" onClick={() => {
        onStay()
        box.current!.focus({ preventScroll: true })
        if (stuck?.recheck) ask.recheck()
        changed()
      }}>다시 확인</button></div>}
      {shown && <TargetPanel key={shown.rfqVendorId} empNo={empNo} vendor={shown} sync={sync} readOnly={locked} changes={changes} mailing={mailing} onChanged={changed} onClose={() => {
        onPanel()
        ;(opener.current?.isConnected ? opener : box).current?.focus({ preventScroll: true }) // 협상을 끝냈으면 누른 줄이 사라짐
      }} onSignedOut={onSignedOut} />}
    </Card>
  )
}
