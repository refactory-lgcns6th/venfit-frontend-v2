import { useEffect, useState } from 'react'
import { api, type ApiError } from './api'
import { beforeRecord, statusOf } from './task'

type Task<T> = { to: string; body: unknown; about: T; key: string; taskRunId?: string; callsLeft?: number; takenAt?: number; lost?: string }
export type Stuck = { text: string; recheck?: true; lost?: true; paused?: true; taken?: true; refused?: true } // lost면 이미 접수됐을 수도 있음. paused면 담당자가 보류해 재개를 기다림. taken이면 다른 작업이 이어받아 결과를 기다림. refused면 접수되지 않음
type Options<T> = {
  unsure: string // 끝났는지 확인하지 못함
  halted: string // 끝까지 하지 못함
  refusedOf: (e: ApiError) => Stuck
  onAccepted?: (about: T) => void // 접수됨
  onEnd: (done?: T) => void // 끝까지 했을 때만 값이 있음
  onSignedOut: () => void
  scope?: string // 같은 경로에서도 따로 볼 작업의 이름
  isHeld?: () => Promise<boolean> // 지금 보류 중인지 새로 읽음. 재개하면 다시 확인할 화면만 줌
  hasResult?: (about: T) => Promise<boolean> // 다른 작업이 이어받아 상태를 볼 수 없을 때 결과가 나왔는지 새로 읽음
  early?: true // 결과가 작업이 끝나기 전에 나올 수 있어 hasResult를 먼저 봄
}

// API 경로와 scope마다 하나. 다른 대화에 다녀와도 이어서 확인하고, 응답을 못 받아도 같은 키로 보내 한 번만 하게 카드 밖에 둠
const tasks = new Map<string, Task<unknown>>()

const TAKEN_LIMIT = 15 * 60_000 // 추천 작업의 시간 한도. 이어받은 작업이 실패해도 다시 요청할 수 있게 함

// 접수만 하고 결과는 U-116으로 확인하는 작업. 떠났다 돌아오거나 다시 확인하면 멈춘 데부터 이어서 함
export function useTask<T>(path: string, { unsure, halted, refusedOf, onAccepted, onEnd, onSignedOut, scope = '', isHeld, hasResult, early }: Options<T>) {
  const name = `${path} ${scope}`
  const [task, setTask] = useState(() => tasks.get(name) as Task<T> | undefined)
  const [stuck, setStuck] = useState<Stuck & { about: T }>() // 어느 대상의 작업이었는지 끝난 뒤에도 앎
  const [checks, setChecks] = useState(0)
  const [callsLeft, setCallsLeft] = useState(task?.callsLeft) // 접수할 때 남은 조사 횟수. U-044와 U-045만 줌

  useEffect(() => {
    if (!task) return
    const stop = new AbortController()
    const signal = () => AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)])
    const end = (done?: T) => {
      tasks.delete(name)
      setTask(undefined)
      onEnd(done)
    }
    const follow = async () => {
      if (!task.taskRunId) {
        const accepted = await api<{ taskRunId: string; metadataCallsRemaining?: number }>('POST', task.to, { body: task.body, idempotencyKey: task.key, signal: signal() })
        task.taskRunId = accepted.taskRunId
        task.callsLeft = accepted.metadataCallsRemaining
        if (!stop.signal.aborted) {
          setCallsLeft(task.callsLeft)
          onAccepted?.(task.about)
        }
      }
      for (;;) {
        if (early && await hasResult?.(task.about)) return stop.signal.aborted ? undefined : end(task.about)
        const status = await statusOf(() => api('GET', `/operations/${encodeURIComponent(task.taskRunId!)}`, { signal: signal() }), isHeld)
        if (stop.signal.aborted) return
        if (status === 'DONE') return end(task.about)
        if (status === 'HELD') {
          task.takenAt = undefined // 재개하면 또 새 작업이 이어받음
          return setStuck({ text: '업무를 보류해서 멈췄어요. 재개하면 이어서 진행돼요.', recheck: true, paused: true, about: task.about })
        }
        if (status === 'TAKEN' && hasResult) {
          if (await hasResult(task.about)) return stop.signal.aborted ? undefined : end(task.about)
          if (stop.signal.aborted) return
          task.takenAt ??= Date.now()
          if (Date.now() - task.takenAt < TAKEN_LIMIT) return setStuck({ text: `${unsure} 15분이 지난 뒤에도 나오지 않으면 다시 요청할 수 있어요.`, recheck: true, taken: true, about: task.about })
        }
        if (status !== 'PENDING' && status !== 'RUNNING') {
          setStuck({ ...status === 'TAKEN' && !hasResult ? { text: unsure, recheck: true } : { text: halted }, about: task.about })
          return end()
        }
        await new Promise((r) => setTimeout(r, 2000))
        if (stop.signal.aborted) return
      }
    }
    follow().catch((e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      let next: Stuck = task.taskRunId ? { text: unsure, recheck: true, lost: e.code === 'NOT_FOUND' ? undefined : true } : refusedOf(e)
      if (task.lost && !task.taskRunId && beforeRecord(e)) next = { text: `${task.lost} ${next.text}`, recheck: true, lost: true } // 키를 버리면 두 번 접수될 수 있음
      else if (next.lost && !task.taskRunId) task.lost = next.text
      setStuck({ ...next, refused: !task.taskRunId && !next.lost || undefined, about: task.about })
      if (!next.lost) end()
    })
    return () => stop.abort()
  }, [task, checks])

  return {
    task, stuck, callsLeft,
    start: (body: unknown, about: T, to = path) => { // to는 대상마다 접수하는 경로가 다를 때만 줌
      const next = { to, body, about, key: crypto.randomUUID() }
      tasks.set(name, next)
      setStuck(undefined)
      setCallsLeft(undefined)
      setTask(next)
    },
    drop: () => { // 결과가 더는 쓰이지 않는 작업. 기다리지 않음
      tasks.delete(name)
      setStuck(undefined)
      setTask(undefined)
    },
    recheck: () => {
      setStuck(undefined)
      setChecks((n) => n + 1)
    },
  }
}
