type Read = { status: string; error?: string }

// U-116의 작업 상태. 담당자가 보류해 재개를 기다리면 HELD, 재개했는데 다른 작업이 이어받아 더 볼 수 없으면 TAKEN
export async function statusOf(read: () => Promise<Read>, isHeld?: () => Promise<boolean>) {
  const paused = (t: Read) => t.status === 'STOPPED' && t.error === 'BUYER_HOLD'
  let now = await read()
  if (!isHeld || !paused(now)) return now.status
  if (await isHeld()) return 'HELD'
  now = await read() // 그 사이 재개했을 수 있음
  if (!paused(now)) return now.status
  return await isHeld() ? 'HELD' : 'TAKEN'
}

// 백엔드가 접수 기록을 보기 전에 돌려주는 오류. 응답을 잃은 요청을 같은 키로 다시 확인하다 받으면 앞 요청이 접수됐는지 아직 모름
export const beforeRecord = ({ code }: { code: unknown }) => code === 'NETWORK_NOT_ALLOWED' || code === 'FORBIDDEN' || code === 'ERP_UNAVAILABLE'
