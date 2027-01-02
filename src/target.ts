export type Target = { purchaseRequestId: string; erpPrNo: string | null; itemNames: string[] }
export type Asked = { at: number; targets: Target[] } // at은 후보가 왔을 때까지 받은 글자 수

// 후보를 그 질문 바로 아래에 두게 답변을 나눔. 끝난 답변을 다시 받으면 후보가 글보다 먼저 와서 글 끝에 둠
export function piecesOf(text: string, asked: Asked[] = []): { text: string; targets?: Target[] }[] {
  let from = 0
  const pieces = asked.filter((a) => a.at).map(({ at, targets }) => ({ text: text.slice(from, from = at).trim(), targets }))
  const rest = pieces.length ? text.slice(from).trim() : text
  const late = asked.filter((a) => !a.at).map(({ targets }) => ({ text: '', targets }))
  return [...pieces, ...(rest || !pieces.length ? [{ text: rest }] : []), ...late]
}
