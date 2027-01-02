import { useEffect, useRef, useState } from 'react'
import { api, goneOf, type ApiError, type Gone } from './api'
import { specValueOf, whenOf } from './format'
import { Panel } from './Panel'
import { TradeHistory } from './TradeHistory'
import { VendorDetail } from './VendorDetail'
import { ERP, evidenceOf, judgmentsOf, SPEC_RESULT, specOf, type Evidence, type Run, type Vendor } from './recommend'

type Props = { lineId: string; run: Run; vendor: Vendor; onGone: () => void; /* 표도 볼 수 없게 됐을 수 있음 */ onClose: () => void; onSignedOut: () => void }

// U-041. 표에서 보던 추천 결과의 근거를 보여 주려고 evalRunId를 함께 보냄
export function EvidencePanel({ lineId, run: { evalRunId, criteria }, vendor, onGone, onClose, onSignedOut }: Props) {
  const [found, setFound] = useState<Evidence>()
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading')
  const [gone, setGone] = useState<Gone>()
  const [tries, setTries] = useState(0)
  const top = useRef<HTMLDivElement>(null)

  // 다시 추천한 결과로 바뀌면 앞 추천의 근거를 남기지 않음
  useEffect(() => {
    if (top.current!.parentElement!.contains(document.activeElement)) top.current!.focus({ preventScroll: true }) // 곧 누른 링크가 사라짐
    setFound(undefined)
    setGone(undefined)
  }, [evalRunId])
  useEffect(() => {
    const stop = new AbortController()
    setState('loading')
    api<Evidence>('GET', `/purchase-request-lines/${encodeURIComponent(lineId)}/recommendation/vendors/${vendor.vendorId}?${new URLSearchParams({ evalRunId })}`, { signal: stop.signal }).then(
      (data) => {
        setFound(data)
        setGone(undefined)
        setState('done')
      },
      (e: ApiError) => {
        if (stop.signal.aborted) return
        if (e.code === 'AUTH_REQUIRED') return onSignedOut()
        const gone = goneOf(e, '이 근거를')
        setGone(gone)
        setState('failed')
        if (!gone) return
        setFound(undefined)
        onGone()
      },
    )
    return () => stop.abort()
  }, [lineId, evalRunId, vendor.vendorId, tries])

  const spec = specOf(vendor)
  const judgments = found && judgmentsOf(found, vendor, criteria)
  return (
    <Panel title="업체 근거" onClose={onClose}>
      <div className="panel-sum" ref={top} tabIndex={-1}>
        <b>{vendor.vendorName ?? '업체명 없음'}</b>
        <span>{vendor.isExistingSupplier ? '기존 거래처' : '신규 업체'}{vendor.rank !== null && ` · ${vendor.rank}순위`}</span>
      </div>
      {!gone && <div className="verdict-box"><span className={`v ${spec.tone}`}>{vendor.specMatch === 'PENDING' ? spec.text : `스펙 ${spec.text}`}</span>{vendor.reason && <p>{vendor.reason}</p>}</div>}
      <div role="status" className="panel-state">
        {state === 'loading' && <p className="muted">근거를 불러오고 있어요.</p>}
        {state === 'failed' && <p className="err">{gone?.text ?? (found ? '최신 근거를 불러오지 못했어요.' : '근거를 불러오지 못했어요.')}</p>}
        {found?.isRefreshing && <p>이 업체의 근거를 새로 모으고 있어요. 아래 내용이 바뀔 수 있어요.</p>}
      </div>
      {(!gone || gone.again) && (state === 'failed' || found?.isRefreshing) && <button type="button" className="btn btn-sec" disabled={state === 'loading'} onClick={() => { top.current!.focus({ preventScroll: true }); setTries((n) => n + 1) }}>다시 확인</button>}
      {found && judgments && (
        <>
          <dl className="kv">
            <dt>평가 때 업체명</dt><dd>{found.vendorNameAtEvaluation ?? '확인 안 됨'}</dd>
            <dt>영업 상태</dt><dd>{found.bizStatus ?? '확인 안 됨'}{found.bizStatusAsOf && <small>{whenOf(found.bizStatusAsOf)} 확인</small>}</dd>
            <dt>ERP 거래</dt><dd>{ERP[found.erpTradingStatus ?? ''] ?? '확인 안 됨'}</dd>
            {found.itemMatch && <><dt>비교한 품목</dt><dd>{found.itemMatch.internalName}{found.itemMatch.vendorRaw && <small>업체 표기: {found.itemMatch.vendorRaw}</small>}</dd></>}
          </dl>
          <section className="panel-part">
            <h3 className="panel-sec">스펙 비교{found.specMatches.length > 0 && ` ${found.specMatches.length}개`}</h3>
            {found.specMatches.map((s, i) => (
              <div className="ev" key={i}>
                <div className="ev-top">{s.specName}<span className={`v ${SPEC_RESULT[s.result][1]}`}>{SPEC_RESULT[s.result][0]}</span></div>
                <p>요청 {s.requested ? specValueOf(s.requested) : '없음'}{(s.vendorValue || s.result === 'UNKNOWN') && ` · 업체 ${s.vendorValue?.rawValue ?? '확인 안 됨'}`}</p>
                {!s.vendorValue && s.result !== 'UNKNOWN' && <p className="muted">업체 값이 하나로 남아 있지 않아요. 아래 판정 근거를 확인해 주세요.</p>}
                {s.reviewRequired && <p className="muted">담당자가 한 번 더 확인해야 해요.</p>}
              </div>
            ))}
            {!found.specMatches.length && <p className="muted">{vendor.specMatch === 'PENDING' ? '스펙 대조를 마치지 못했어요. 맞지 않는다는 뜻은 아니에요.' : '비교한 스펙이 없어요.'}</p>}
          </section>
          <section className="panel-part">
            <h3 className="panel-sec">조건별 판정{judgments.length > 0 && ` ${judgments.length}개`}</h3>
            {judgments.map((j, i) => (
              <div className="ev" key={i}>
                <div className="ev-top">{j.label}<span className={`v ${j.tone}`}>{j.result}</span></div>
                {j.reason && <p>{j.reason}</p>}
                {j.missing && <p className="muted">{j.missing}</p>}
                {j.validUntil && <p className="muted">근거 유효기간: {j.validUntil}까지</p>}
                {j.limited && <p className="muted">일부 모델이나 사업장에만 적용되는 판정이에요.</p>}
                {j.evidences.map((e) => {
                  const { href, host, text } = evidenceOf(e)
                  return (
                    <div key={e.evidenceId}>
                      {e.snippet && <p className="quote">{e.snippet}</p>}
                      <cite>{href && <a className="link" href={href} target="_blank" rel="noreferrer">{host}<span className="sr"> 새 창</span></a>}{href && text && ' · '}{text || !href && '출처 정보 없음'}</cite>
                    </div>
                  )
                })}
              </div>
            ))}
            {!judgments.length && <p className="muted">판정한 조건이 없어요.</p>}
          </section>
        </>
      )}
      {!gone && <VendorDetail vendorId={vendor.vendorId} onSignedOut={onSignedOut} />}
      {!gone && <TradeHistory lineId={lineId} vendorId={vendor.vendorId} onSignedOut={onSignedOut} />}
      <p className="muted">현재 단가, 납기, 공급 가능 수량은 견적요청으로 확인해요.</p>
    </Panel>
  )
}
