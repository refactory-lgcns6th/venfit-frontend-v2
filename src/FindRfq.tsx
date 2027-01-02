import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { api, goneOf, requestIdOf, type ApiError } from './api'
import { sentTo, type Detail, type Found } from './reply'

// 후보가 없는 회신을 연결할 업체를 구매요청 번호로 찾음(U-020, U-021)
export function FindRfq({ onFound, onGone, onSignedOut }: { onFound: (found: Found[]) => void; onGone: (text: string) => void; onSignedOut: () => void }) {
  const [prNo, setPrNo] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>()
  const running = useRef<AbortController>(undefined)
  const id = useId()
  useEffect(() => () => running.current?.abort(), [])

  const find = async (e: FormEvent) => {
    e.preventDefault()
    const asked = prNo.trim()
    if (busy || !asked) return
    const { signal } = (running.current = new AbortController())
    setBusy(true)
    try {
      const found = sentTo(await api<Detail>('GET', `/purchase-requests/${encodeURIComponent(await requestIdOf(asked, signal))}`, { signal }))
      onFound(found)
      setSaid({
        text: found.length ? `${asked}에서 견적요청을 보낸 업체를 찾았어요. 아래에서 골라 주세요.`
          : `${asked}에는 회신을 연결할 수 있는 업체가 없어요. 견적요청을 보냈고 끝나지 않은 품목의 업체만 연결할 수 있어요.`,
      })
    } catch (e) {
      if (signal.aborted) return
      const { code, message } = e as ApiError
      if (code === 'AUTH_REQUIRED') return onSignedOut()
      if (code === 'NOT_FOUND') onFound([])
      else if (goneOf({ code }, '')) return onGone(`구매요청을 확인하지 못했어요. ${message}`) // 회신도 볼 수 없게 됐는지 다시 읽어 확인함
      setSaid(code === 'NOT_FOUND' ? { text: `${asked} 구매요청을 찾지 못했어요. 번호가 맞는지, 담당하는 구매요청인지 확인해 주세요.` }
        : { text: `구매요청을 확인하지 못했어요. ${message || '잠시 뒤 다시 찾아 주세요.'}`, bad: true }) // 일부만 조회됐으면 문구가 빔
    }
    setBusy(false)
  }
  return (
    <>
      <p>벤핏이 찾은 후보가 없어요. 구매요청 번호로 업체를 찾아 주세요.</p>
      <form className="find-rfq" onSubmit={(e) => void find(e)}>
        <div className="field">
          <label htmlFor={id}>구매요청 번호</label>
          <input id={id} value={prNo} maxLength={50} autoComplete="off" onChange={(e) => setPrNo(e.target.value)} />
        </div>
        <button className="btn btn-sec" aria-disabled={busy || !prNo.trim()}>찾기</button>
      </form>
      <div role="status">{busy ? <p className="muted">구매요청을 찾고 있어요.</p> : said && <p className={said.bad ? 'err' : 'muted'}>{said.text}</p>}</div>
    </>
  )
}
