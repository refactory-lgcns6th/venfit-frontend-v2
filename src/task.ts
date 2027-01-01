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
