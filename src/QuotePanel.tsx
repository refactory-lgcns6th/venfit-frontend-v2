import { amountFrom, cellsOf, matchOf, type CompareRow } from './compare'
import { Panel } from './Panel'
import type { Quote } from './quote'
import type { useDownload } from './useDownload'

type Props = { row: CompareRow; uom: string; today: string; quote?: Quote | null; /* 없으면 불러오는 중, null이면 불러오지 못함 */ file: ReturnType<typeof useDownload>; onClose: () => void }

// 비교표 한 줄의 견적. 금액과 품목을 무엇으로 확인했는지 보여 주고 원본을 받게 함
export function QuotePanel({ row, uom, today, quote, file, onClose }: Props) {
  const c = cellsOf(row, uom, today)
  const name = row.vendorName ?? '업체명 없음'
  const match = matchOf(row, quote)
  const from = amountFrom(row, quote)
  return (
    <Panel title="견적 원본" onClose={onClose}>
      <div className="panel-sum"><b>{name}</b><span>{c.standing}</span></div>
      <dl className="kv">
        <dt>최종 금액</dt><dd>{c.amount}{from && <small>{from}</small>}{c.unitPrice && <small>{c.unitPrice}</small>}</dd>
        <dt>예상 입고일</dt><dd>{c.arrival}{c.meets && <small>{c.meets}</small>}{c.basis && <small>{c.basis}</small>}</dd>
        <dt>품목</dt><dd>{row.rawItemText ?? '확인 안 됨'}{match && <small>{match}</small>}</dd>
        {c.terms.length > 0 && <><dt>조건</dt><dd>{c.terms.map((t) => <div key={t}>{t}</div>)}</dd></>}
      </dl>
      <div role="status" className="panel-state">
        {quote === undefined && <p className="muted">금액의 원문 위치를 불러오고 있어요.</p>}
        {quote === null && <p className="err">금액의 원문 위치와 담당자가 확인한 근거를 불러오지 못했어요.</p>}
        {quote && !quote.sourceDocId && <p className="muted">{quote.sourceSelectionRequired ? '첨부된 PDF 중 어느 것이 견적서인지 아직 정하지 않아 원본을 받을 수 없어요.' : '받을 수 있는 원본 파일이 없어요.'}</p>}
      </div>
      {(quote === null || quote?.sourceDocId) && <button type="button" className="btn btn-sec" aria-disabled={file.busy} onClick={() => void file.take(`/quotes/${encodeURIComponent(row.quoteId!)}/source?format=pdf`, `${name} 견적서`)}>견적서 원본 내려받기</button>}
      {file.status}
    </Panel>
  )
}
