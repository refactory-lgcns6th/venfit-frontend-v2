import { useId, useRef, useState } from 'react'
import { api, type ApiError } from './api'
import { mappingOf, mappingRefusedOf, type Mapping } from './codemap'
import { VendorDetail } from './VendorDetail'
import { WaitingList, type OnSettled, type Said } from './WaitingList'

type Props = { open: boolean; onOpen: (open: boolean) => void; onSignedOut: () => void }

// 확정하는 중인 대응. 첫 화면을 떠났다 와도 끝나기 전에 다시 확정하지 않고 결과를 이어 봄
const confirming = new Map<string, Promise<Said | void>>()
const confirmed = new Set<string>() // 되돌릴 수 없으므로 늦은 조회에 확정 전으로 나와도 다시 묻지 않음

// ERP 거래처와 품목코드 가운데 자동으로 정해지지 않은 대응(U-132, U-133)
export const CodeMappings = (props: Props) => (
  <WaitingList<Mapping> name="확인할 ERP 대응" ask="ERP 거래처와 품목코드가 어느 것인지 확인해 주세요" noteOf={(items, more) => `${items.length}건${more}`}
    path="/erp-code-mappings" left={(m) => !confirmed.has(m.tenantCodeMapId)} pending={() => confirming.values()} {...props}>
    {(items, onSettled) => <ul className="evs">{items.map((m) => <MappingForm key={m.tenantCodeMapId} mapping={m} onSettled={onSettled} onSignedOut={props.onSignedOut} />)}</ul>}
  </WaitingList>
)

// 후보가 하나여도 담당자가 골라야 함
function MappingForm({ mapping, onSettled, onSignedOut }: { mapping: Mapping; onSettled: OnSettled; onSignedOut: () => void }) {
  const [picked, setPicked] = useState<string>()
  const [seen, setSeen] = useState<string>() // 정보를 불러온 업체
  const [, redraw] = useState(0)
  const { tenantCodeMapId: key } = mapping
  const { vendor, title, options } = mappingOf(mapping)
  const id = useId()
  const box = useRef<HTMLLIElement>(null)
  const chosen = options.find((o) => o.key === picked)
  const unseen = vendor && seen !== picked
  const saving = confirming.has(key)

  const confirm = async () => {
    if (saving || !chosen || unseen) return
    const from = box.current
    const done = api('POST', `/erp-code-mappings/${encodeURIComponent(key)}/confirm`, { body: chosen.body }).then((): Said => {
      confirmed.add(key)
      return { text: `${title}: 확정했어요.`, of: key }
    }, (e: ApiError): Said | void => e.code === 'AUTH_REQUIRED' ? undefined : { text: `${title}: ${mappingRefusedOf(e)}`, error: true, of: key }).finally(() => confirming.delete(key))
    confirming.set(key, done)
    redraw((n) => n + 1)
    const said = await done
    redraw((n) => n + 1)
    if (said) onSettled(said, from)
    else onSignedOut()
  }
  return (
    <li className="ev" ref={box}>
      <div className="ev-top"><span id={id}>{title}</span><span className="ev-side">{vendor ? 'ERP 거래처' : 'ERP 품목코드'}</span></div>
      {!options.length && <p className="muted">이름이 같은 {vendor ? '업체를' : '품목을'} 벤핏에서 찾지 못했어요.</p>}
      {options.length > 0 && (
        // 되돌릴 수 없어서 버튼으로만 저장함
        <form className="link-form" aria-labelledby={id} onSubmit={(e) => e.preventDefault()}>
          <fieldset disabled={saving}>
            <legend>벤핏의 어느 {vendor ? '업체' : '품목'}인가요?</legend>
            {options.map((o) => (
              <label className="choice" key={o.key}>
                <input className="chk" type="radio" name={id} checked={picked === o.key} onChange={() => { setPicked(o.key); setSeen(undefined) }} />
                <span>{o.name}{o.note && <span className="muted">{o.note}</span>}</span>
              </label>
            ))}
          </fieldset>
          {vendor && chosen && <VendorDetail key={chosen.key} vendorId={Number(chosen.key)} onFound={() => setSeen(chosen.key)} onSignedOut={onSignedOut} />}
          <p className="muted" id={id + 'why'}>{vendor && '이름만 같은 다른 업체일 수 있어요. 사업자번호를 확인해 주세요. '}확정하면 다른 {vendor ? '업체로' : '품목으로'} 바꿀 수 없어요.{chosen && unseen && ' 업체 정보를 불러온 뒤에 확정할 수 있어요.'}</p>
          <div role="status">{saving && <p className="muted">확정하고 있어요.</p>}</div>
          <button type="button" className="btn btn-pri" disabled={!chosen || unseen} aria-disabled={saving} aria-describedby={id + 'why'} onClick={() => void confirm()}>확정</button>
        </form>
      )}
    </li>
  )
}
