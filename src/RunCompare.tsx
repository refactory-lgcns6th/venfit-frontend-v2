import { changesOf, judgedOf, type Run, type Vendor } from './recommend'

type Props = { before: Run; now: Run; chosen: number[] /* 고르거나 견적을 요청한 업체 */; onStay: () => void /* 펼쳐도 누른 줄이 밀리지 않게 함 */ }

const cell = (v?: Vendor) => v ? <>{v.rank !== null ? `${v.rank}순위` : '순위 없음'}<span className="sub">조건 {judgedOf(v).text}{judgedOf(v).sub && ` · ${judgedOf(v).sub}`}</span><span className="sub">{v.reason}</span></> : '표에 없음'

// 조건을 바꾸거나 더 조사하기 전과 지금의 추천. 표의 선택은 바꾸지 않음
export function RunCompare({ before, now, chosen, onStay }: Props) {
  const { added, removed, vendors } = changesOf(before, now)
  return (
    <details className="card-more">
      <summary onClick={onStay}>이전 추천과 비교</summary>
      {added.map((c) => <p key={c.criterionKey}>더한 조건: {c.name} <small>{c.isRequired ? '필수' : '참고'}</small></p>)}
      {removed.map((c) => <p key={c.criterionKey}>뺀 조건: {c.name} <small>{c.isRequired ? '필수' : '참고'}</small></p>)}
      {!added.length && !removed.length && <p>조건은 이전과 같아요.</p>}
      {vendors.length ? (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>업체</th><th>이전</th><th>지금</th></tr></thead>
            <tbody>
              {vendors.map((v) => (
                <tr key={v.vendorId}>
                  <th scope="row" className="vname"><b>{v.vendorName ?? '업체명 없음'}</b>{chosen.includes(v.vendorId) && <span>고른 업체</span>}</th>
                  <td className="why">{cell(v.before)}</td>
                  <td className="why">{cell(v.now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>이전에도 지금도 추천한 업체가 없어요.</p>}
    </details>
  )
}
