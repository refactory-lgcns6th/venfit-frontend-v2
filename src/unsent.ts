// 보내지 않은 글. 로그인하러 나갔다 와도 남게 탭이 닫힐 때까지 둠
// 같은 탭에서 다른 사람이 로그인해도 보이지 않게 사번으로 나눔. 대화 ID가 없으면 새 대화. 보류 사유는 대화 ID 대신 대상의 API 경로로 나눔
const keyOf = (empNo: string, conversationId = '') => `unsent ${empNo} ${conversationId}`

export const unsentOf = (empNo: string, conversationId?: string) => sessionStorage.getItem(keyOf(empNo, conversationId)) ?? ''

let loggedOut = false // 로그인하면 화면을 새로 열어 처음 값으로 돌아감

export function keepUnsent(empNo: string, conversationId: string | undefined, text: string) {
  if (loggedOut) return // 늦게 온 실패가 지운 글을 되살리지 않게 함
  if (text) sessionStorage.setItem(keyOf(empNo, conversationId), text)
  else sessionStorage.removeItem(keyOf(empNo, conversationId))
}

// 첫 문장을 보내 대화가 생기면, 답을 기다리며 쓰던 글을 그 대화로 옮김
export function moveUnsent(empNo: string, conversationId: string) {
  keepUnsent(empNo, conversationId, unsentOf(empNo))
  keepUnsent(empNo, undefined, '')
}

// 보냈지만 서버가 받았는지 모르는 글. 그 전에 로그인이 만료되면 입력창에 되돌림
let sending: { empNo: string; conversationId?: string; text: string } | undefined

export const holdSending = (empNo: string, conversationId: string | undefined, text: string) => { sending = { empNo, conversationId, text } }
export const dropSending = () => { sending = undefined }

// 답이 오기 전에 화면을 떠나면 받았는지 알 수 없음. 만료라면 곧 드러나므로 잠시만 들고 있음
export function dropSendingSoon() {
  const held = sending
  setTimeout(() => { if (sending === held) dropSending() }, 10_000)
}

export function restoreSending() {
  if (!sending) return
  const { empNo, conversationId, text } = sending
  keepUnsent(empNo, conversationId, [text, unsentOf(empNo, conversationId)].filter(Boolean).join('\n'))
  dropSending()
}

export function clearUnsent() {
  loggedOut = true
  sessionStorage.clear()
  dropSending()
}
