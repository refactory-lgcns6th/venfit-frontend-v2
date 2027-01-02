import { useEffect, useState } from 'react'
import { api, type ApiError } from './api'
import { mirrorOf, type Mirror } from './mirror'

type Props = { changes: string; onSignedOut: () => void }

// U-100. 스스로 되풀이해 읽으면 미사용 만료가 걸리지 않아(U-144) 대화를 옮기거나 답변이 끝날 때(changes)만 다시 읽음
export function MirrorStatus({ changes, onSignedOut }: Props) {
  const [found, setFound] = useState<Mirror>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const stop = new AbortController()
    api<Mirror>('GET', '/data/mirror/status', { signal: stop.signal }).then(
      (data) => { setFound(data); setFailed(false) },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        if (e.code === 'FORBIDDEN') setFound(undefined) // 역할이 없는 사람에게는 보여 주지 않음
        setFailed(e.code !== 'FORBIDDEN')
      },
    )
    return () => stop.abort()
  }, [changes])

  if (!found) return failed && <p className="side-note">업체 데이터 기준 시각을 확인하지 못했어요.</p>
  const { title, warnings, rows } = mirrorOf(found)
  return (
    <details className="mirror">
      <summary>{title}{[...warnings, ...(failed ? ['지금 상태를 다시 확인하지 못했어요.'] : [])].map((w) => <span key={w}>{w}</span>)}</summary>
      <dl>{rows.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
    </details>
  )
}
