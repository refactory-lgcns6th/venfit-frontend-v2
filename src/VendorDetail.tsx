import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { vendorInfoOf, type VendorInfo } from './recommend'

type Row = { name: string; role?: string; specs: string; note?: string }

const List = ({ rows }: { rows: Row[] }) => {
  const list = (part: Row[]) => (
    <ul className="evs">
      {part.map((r, i) => (
        <li className="ev" key={i}>
          <div className="ev-top">{r.name}{r.role && <span className="ev-side">{r.role}</span>}</div>
          {r.specs && <p>{r.specs}</p>}
          {r.note && <p className="muted">{r.note}</p>}
        </li>
      ))}
    </ul>
  )
  return <>{list(rows.slice(0, 5))}{rows.length > 5 && <details><summary>{rows.length - 5}개 더 보기</summary>{list(rows.slice(5))}</details>}</>
}

// U-047. 근거를 불러오지 못해도 업체 정보는 볼 수 있게 따로 불러옴
export function VendorDetail({ vendorId, onFound, onSignedOut }: { vendorId: number; onFound?: () => void; onSignedOut: () => void }) {
  const [found, setFound] = useState<VendorInfo>()
  const [failed, setFailed] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLElement>(null)
  const id = useId()

  useEffect(() => {
    const stop = new AbortController()
    setFailed(undefined)
    api<VendorInfo>('GET', `/vendors/${vendorId}`, { signal: stop.signal }).then((info) => { setFound(info); onFound?.() }, (e: ApiError) => {
      if (stop.signal.aborted) return
      if (e.code === 'AUTH_REQUIRED') return onSignedOut()
      setFailed(e.code === 'NOT_FOUND' ? { text: '벤핏에 등록된 업체 정보가 없어요.' } : goneOf(e, '업체 정보를') ?? { text: '업체 정보를 불러오지 못했어요.', again: true })
    })
    return () => stop.abort()
  }, [vendorId, tries])

  const info = found && vendorInfoOf(found)
  return (
    <>
      <section className="panel-part" ref={box} tabIndex={-1} aria-labelledby={id}>
        <h3 className="panel-sec" id={id}>업체 정보</h3>
        <div role="status" className="panel-state">
          {!found && !failed && <p className="muted">업체 정보를 불러오고 있어요.</p>}
          {failed && <p className="err">{failed.text}</p>}
        </div>
        {failed?.again && <button type="button" className="btn btn-sec" onClick={() => { box.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button>}
        {info && (
          <dl className="kv">
            {info.registrations.map((r) => <Fragment key={r.no}><dt>사업자번호</dt><dd>{r.no}<small>{r.status}</small></dd></Fragment>)}
            {!info.registrations.length && <><dt>사업자번호</dt><dd>확인 안 됨</dd></>}
            {found.erpVendorCode && <><dt>ERP 거래처</dt><dd>{found.erpVendorCode}</dd></>}
          </dl>
        )}
      </section>
      {info && (
        <section className="panel-part">
          <h3 className="panel-sec">취급 품목</h3>
          {info.items.length ? <List rows={info.items} /> : <p className="muted">확인된 취급 품목이 없어요.</p>}
        </section>
      )}
      {!!info?.summaries.length && (
        <section className="panel-part">
          <h3 className="panel-sec">공급 집계</h3>
          <p className="muted">여러 회사의 입고 실적을 모은 정보예요. 직접 제조하거나 인증을 받았다는 뜻은 아니에요.</p>
          <List rows={info.summaries} />
        </section>
      )}
    </>
  )
}
