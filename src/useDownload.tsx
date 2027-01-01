import { useState } from 'react'
import { download, type ApiError } from './api'

// 파일을 하나씩 받음. 진행과 오류는 status에 보임
export function useDownload(onSignedOut: () => void) {
  const [file, setFile] = useState<{ busy?: true; error?: string }>({})
  const take = async (path: string, name: string) => {
    if (file.busy) return
    setFile({ busy: true })
    try {
      await download(path)
      setFile({})
    } catch (e) {
      const { code, message } = e as ApiError
      if (code === 'AUTH_REQUIRED') return onSignedOut()
      setFile({ error: `${name}: ${message}` })
    }
  }
  const status = (
    <div role="status">
      {file.busy && <p className="muted">파일을 확인하고 있어요.</p>}
      {file.error && <p className="err">{file.error}</p>}
    </div>
  )
  return { busy: !!file.busy, take, status }
}
