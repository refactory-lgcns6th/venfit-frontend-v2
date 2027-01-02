import { useEffect, useId, useRef, useState } from 'react'
import { api, type ApiError } from './api'
import { comparedOf, titleOf, type Quote } from './quote'
import { unsure } from './select'
import { keepUnsent, unsentOf } from './unsent'
import { useQuoteSave } from './useQuoteSave'

// after: ERP 전송이 끝난 뒤에 온 견적
type Props = { empNo: string; quote: Quote; after: boolean; closed: boolean; onChanged: () => void; onGone: (text: string) => void; onSignedOut: () => void }
type Sent = { take: boolean; was: boolean; reason: string } // take: 비교에 넣을지, was: 보내기 전에 비교에 들어 있었는지
type Draft = { reason: string; sent?: Sent } // sent: 보내는 중이거나 결과를 모르는 결정

// 기한이 지나서 온 견적을 비교에 넣을지 담당자가 정함(U-064). 전송이 끝난 뒤에 온 견적은 쓰기로 정해야 다시 보낼 수 있음. 같은 결정을 또 보내도 결과가 같음
export function LateForm({ empNo, quote, after, closed, ...on }: Props) {
  const path = `/quotes/${encodeURIComponent(quote.quoteId)}/late-decision`
  const [draft, setDraft] = useState<Draft>(() => JSON.parse(unsentOf(empNo, path) || '{"reason":""}'))
  const [take, setTake] = useState(false) // 창에서 묻는 결정
  const [asking, setAsking] = useState(false) // 묻는 동안 견적이 바뀌어도 창을 그대로 둠
  const open = !closed && quote.status !== 'SUPERSEDED'
  const { box, saving, status, hidden, save, say } = useQuoteSave(path, open, on)
  const sure = useRef<HTMLDialogElement>(null)
  const openedAt = useRef(0)
  const id = useId()
  const valid = quote.status === 'VALID'
  const compared = comparedOf(quote) // 유효하지 않은 견적은 넣기로 정했는지 조회로 알 수 없음
  const { reason, sent } = draft
  const takeText = after ? '이 견적 쓰기' : '비교에 넣기'
  const dropText = after ? '이 견적 쓰지 않기' : compared ? '비교에서 빼기' : '비교에 넣지 않기'
  const change = (next: Draft) => {
    setDraft(next)
    keepUnsent(empNo, path, next.reason || next.sent ? JSON.stringify(next) : '')
  }
  const doneText = (d: Sent) => {
    change({ reason: reason === d.reason ? '' : reason }) // 결과를 모르는 사이 새로 쓴 사유는 남김
    const newest = ' 더 최근에 온 견적을 쓰고 있으면 그 견적을 그대로 써요.'
    if (after) return d.take ? `쓰기로 했어요. ERP 전송 카드에서 다시 보낼 수 있어요.${newest}` : '쓰지 않기로 했어요. ERP에 보낸 내용은 그대로예요.'
    return `${d.take ? `비교에 넣기로 했어요.${valid ? '' : ' 최종 금액과 납기가 확인돼야 비교에 들어가요.'}${newest}` : d.was ? '비교에서 뺐어요.' : '비교에 넣지 않기로 했어요.'} 비교표는 다시 계산해야 바뀌어요.`
  }
  useEffect(() => { // 응답을 받지 못했어도 보낸 대로 바뀌었으면 저장된 것
    if (saving || asking || !sent || sent.was === sent.take || compared !== sent.take) return
    if (sent.take || ['VALID', 'INCOMPLETE'].includes(quote.status)) say(doneText(sent)) // 더 최근 견적이나 다시 읽기에 밀려 빠진 것은 뺀 것이 아님
  }, [quote, saving, asking])

  const ask = (next: boolean) => {
    openedAt.current = Date.now()
    setTake(next)
    setAsking(true)
    sure.current!.showModal()
  }
  const send = () => {
    if (Date.now() - openedAt.current < 500) return // 창을 여는 단추를 두 번 눌러 바로 넘어가지 않게 함
    sure.current!.close()
    const sent = { take, was: compared, reason }
    change({ reason, sent })
    save(() => api('POST', path, { body: { decision: take ? 'ACCEPTED' : 'DECLINED', reason: reason.trim() }, idempotencyKey: crypto.randomUUID() }).catch((e: ApiError) => {
      if (!unsure(e)) change({ reason }) // 저장되지 않은 것이 확실함
      throw e
    }), '반영 여부를', '정해졌는지 확인하지 못했어요. 다시 정해도 결과가 같아요.', () => doneText(sent))
  }

  if (hidden && !asking) return null
  return (
    <section className="fix" ref={box} tabIndex={-1} aria-label={`${titleOf(quote)} ${after ? '쓸지' : '비교에 넣을지'} 정하기`}>
      {open && <p>{after ? (compared ? 'ERP 전송이 끝나고 회신 기한도 지나서 왔지만 쓰기로 한 견적이에요.' : `ERP 전송이 끝나고 회신 기한도 지나서 온 견적이라 ${valid ? '담당자가 쓰기로 정해야 다시 보낼 수 있어요.' : '최종 금액과 납기가 확인돼야 쓸 수 있어요.'}`) : compared ? '회신 기한이 지나서 왔지만 비교에 넣은 견적이에요.' : `회신 기한이 지나서 온 견적이라 담당자가 넣기로 정${valid ? '해야' : '하고 최종 금액과 납기도 확인돼야'} 비교에 들어가요.`}</p>}
      {open && (
        <div className="fix-acts">
          {/* 전송이 끝난 뒤에는 값이 빠진 견적을 쓰기로 하면 앞서 받은 견적까지 다시 보낼 수 없게 됨 */}
          {!compared && (valid || !after) && <button type="button" className="btn btn-sec" disabled={saving} aria-label={`${titleOf(quote)} ${takeText}`} onClick={() => ask(true)}>{takeText}</button>}
          <button type="button" className="btn btn-sec" disabled={saving} aria-label={`${titleOf(quote)} ${dropText}`} onClick={() => ask(false)}>{dropText}</button>
        </div>
      )}
      {status}
      <dialog ref={sure} aria-labelledby={id + 'ask'} onClose={() => setAsking(false)} onKeyDown={(e) => e.stopPropagation() /* Esc가 패널까지 닫지 않게 함 */}>
        <h2 id={id + 'ask'}>{after ? `이 견적을 ${take ? '쓸까요?' : '쓰지 않을까요?'}` : take ? '이 견적을 비교에 넣을까요?' : compared ? '이 견적을 비교에서 뺄까요?' : '이 견적을 비교에 넣지 않을까요?'}</h2>
        <p>{titleOf(quote)}</p>
        <p>{after ? `${take ? '이 업체의 가장 최근 견적이면 앞서 받은 견적 대신 쓰여요. 바로 보내지는 않아요.' : 'ERP에 보낸 내용은 바뀌지 않아요.'} 이 견적을 ERP로 보내기 전에는 다시 바꿀 수 있어요.` : take ? `이 업체의 가장 최근 견적이면 앞서 받은 견적 대신 비교에 들어가요.${valid ? '' : ' 최종 금액과 납기를 확인할 때까지 앞서 받은 견적도 비교에서 빠져요.'}` : '이 업체에 앞서 받은 유효한 견적이 있으면 그 견적으로 비교해요.'}{!after && ' 업체를 선정하기 전에는 다시 바꿀 수 있어요.'}</p>
        <form onSubmit={(e) => e.preventDefault()}>
          <div className="field">
            <label htmlFor={id + 'reason'}>사유</label>
            <input id={id + 'reason'} value={reason} autoFocus required maxLength={500} autoComplete="off" onChange={(e) => change({ ...draft, reason: e.target.value })} />
          </div>
          <button type="button" className="btn btn-sec" onClick={() => sure.current!.close()}>돌아가기</button>
          <button type="button" className="btn btn-pri" disabled={!reason.trim()} onClick={send}>{take ? takeText : dropText}</button>
        </form>
      </dialog>
    </section>
  )
}
