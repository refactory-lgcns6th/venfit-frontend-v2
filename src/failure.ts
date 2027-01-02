import type { ApiError, Conversation } from './api.ts'

// 실패한 뒤의 화면. closed면 입력창을 닫고, failed면 다시 불러올 때까지 보내기를 막음
export type After = { phase: 'idle' | 'failed' | 'closed'; text: string; again?: 'reload' | 'resend' }

type Failure = Pick<ApiError, 'code' | 'message'>

export const afterLoadError = ({ code, message }: Failure): After =>
  code === 'NOT_FOUND' ? { phase: 'closed', text: '대화를 찾을 수 없어요. 새 대화를 시작해 주세요.' }
    : code === 'RETENTION_EXPIRED' ? { phase: 'closed', text: '보존 기간이 지나 대화 내용을 볼 수 없어요. 새 대화를 시작해 주세요.' }
      : { phase: 'failed', text: message, again: 'reload' }

// 불러온 대화에서 알릴 것. info면 답변이 실패한 것이 아님
export function afterLoad({ isReadOnly, readOnlyReason, resumable, messages }: Pick<Conversation, 'isReadOnly' | 'readOnlyReason' | 'resumable' | 'messages'>): { text: string; info?: boolean; again: ('reload' | 'resume')[] } | undefined {
  const again = resumable ? ['resume' as const] : []
  if (isReadOnly) return { text: readOnlyReason ?? (resumable ? '지난 대화예요. 이어쓰기를 누르면 하던 업무를 이어 갈 수 있어요.' : '읽기만 할 수 있는 대화예요. 새 대화에서 이어 주세요.'), info: true, again }
  if (messages.at(-1)?.role === 'USER') return { text: '아직 답변이 없어요. 만드는 중일 수 있으니 잠시 뒤 다시 불러와 주세요.', again: ['reload', ...again] }
  return resumable ? { text: '하던 업무가 남아 있어요.', info: true, again } : undefined
}

// 이어쓰기(U-005)가 실패한 뒤. 앞선 요청이 됐는데 응답만 못 받았을 수도 있어, 이어 쓸 수 없다고 하면 대화를 다시 확인하게 함
export const afterResumeError = ({ code, message }: Failure): { text: string; again?: 'reload' | 'resume'; closed?: true } =>
  code === 'NOT_RESUMABLE' ? { text: '이미 이어졌거나 끝난 업무라 이어쓰기를 하지 못했어요. 대화를 다시 불러와 확인해 주세요.', again: 'reload' }
    : ['NOT_FOUND', 'RETENTION_EXPIRED'].includes(code) ? { text: afterLoadError({ code, message }).text, closed: true } // 이제 볼 수 없는 대화
      : { text: message, again: code === 'FORBIDDEN' ? undefined : 'resume' }

// error가 없으면 서버가 받은 뒤 답변 도중에 끊긴 것. 다시 보내지 않고 대화를 다시 불러옴
export function afterSendError(error?: Failure): After {
  if (!error) return { phase: 'idle', text: '답변이 끝나기 전에 연결이 끊겼어요.', again: 'reload' }
  const { code, message } = error
  if (['SESSION_READ_ONLY', 'RETENTION_EXPIRED'].includes(code)) return { phase: 'closed', text: message }
  if (code === 'CUT') return { phase: 'idle', text: '답변을 받지 못했어요.', again: 'resend' }
  return { phase: 'idle', text: message, again: ['NETWORK', 'UNKNOWN', 'NETWORK_NOT_ALLOWED'].includes(code) || code.endsWith('_UNAVAILABLE') ? 'resend' : undefined }
}
