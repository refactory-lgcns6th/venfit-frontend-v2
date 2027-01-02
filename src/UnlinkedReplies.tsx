import { whenOf } from './format'
import { attributed, linking } from './LinkForm'
import type { Unlinked } from './reply'
import { ReplyItem } from './ReplyPanel'
import { WaitingList } from './WaitingList'

type Props = { empNo: string; open: boolean; onOpen: (open: boolean) => void; onSignedOut: () => void }

const saidOf = (to?: string[] | string) => typeof to === 'string' ? to : to ? '회신을 연결했어요. 고른 견적요청에서 볼 수 있어요.' : '이미 연결됐거나 볼 수 없게 된 회신이에요.'

// 어느 견적요청의 회신인지 확인되지 않은 회신(U-135)
export const UnlinkedReplies = ({ empNo, open, onOpen, onSignedOut }: Props) => (
  <WaitingList<Unlinked> name="연결할 회신" ask="어느 견적요청의 회신인지 확인해 주세요" noteOf={(items, more) => `회신 ${items.length}통${more} · 최근 ${whenOf(items[0].receivedAt)}`}
    path="/received-messages" query={{ processStatus: 'LINK_WAIT' }} left={(r) => !attributed.has(r.mailMessageId)} pending={() => [...linking.values()].map(({ done }) => done.then(() => {}))} {...{ open, onOpen, onSignedOut }}>
    {(items, onSettled) => <ul className="evs">{items.map((r) => <ReplyItem key={r.mailMessageId} empNo={empNo} reply={r} here="" readOnly={false} onChanged={(to) => onSettled({ text: saidOf(to) })} onSignedOut={onSignedOut} />)}</ul>}
  </WaitingList>
)
