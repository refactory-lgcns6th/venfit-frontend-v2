import type { ApiError } from './api.ts'

// 실패한 뒤의 화면. closed면 입력창을 닫고, failed면 다시 불러올 때까지 보내기를 막음
export type After = { phase: 'idle' | 'failed' | 'closed'; text: string; again?: 'reload' | 'resend' }

type Failure = Pick<ApiError, 'code' | 'message'>

export const afterLoadError = ({ code, message }: Failure): After =>
  code === 'NOT_FOUND' ? { phase: 'closed', text: '대화를 찾을 수 없어요. 새 대화를 시작해 주세요.' }
    : code === 'RETENTION_EXPIRED' ? { phase: 'closed', text: '보존 기간이 지나 대화 내용을 볼 수 없어요. 새 대화를 시작해 주세요.' }
      : { phase: 'failed', text: message, again: 'reload' }

// error가 없으면 서버가 받은 뒤 답변 도중에 끊긴 것. 다시 보내지 않고 대화를 다시 불러옴
export function afterSendError(error?: Failure): After {
  if (!error) return { phase: 'idle', text: '답변이 끝나기 전에 연결이 끊겼어요.', again: 'reload' }
  const { code, message } = error
  if (['SESSION_READ_ONLY', 'RETENTION_EXPIRED'].includes(code)) return { phase: 'closed', text: message }
  if (code === 'CUT') return { phase: 'idle', text: '답변을 받지 못했어요.', again: 'resend' }
  return { phase: 'idle', text: message, again: ['NETWORK', 'UNKNOWN', 'NETWORK_NOT_ALLOWED'].includes(code) || code.endsWith('_UNAVAILABLE') ? 'resend' : undefined }
}
