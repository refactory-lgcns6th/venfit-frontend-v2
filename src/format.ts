// 서버 시각은 UTC. 오늘은 시각, 그 전은 날짜로 보여 줌
export function whenOf(iso: string, now = new Date()) {
  const at = new Date(iso)
  const day = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  return day(at) === day(now)
    ? at.toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' })
    : at.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', ...(day(at).slice(0, 4) !== day(now).slice(0, 4) && { year: 'numeric' }) })
}

// 날짜만 있는 값은 오늘이어도 시각으로 바꾸지 않음
export const dayOf = (date: string) => new Date(date).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' })

export type Spec = { specName: string; unit?: string | null; value?: unknown; minValue?: unknown; maxValue?: unknown; categorical?: unknown }

export function specValueOf({ unit, value, minValue, maxValue, categorical }: Spec) {
  const u = unit ?? ''
  const range = [minValue != null && `${minValue}${u} 이상`, maxValue != null && `${maxValue}${u} 이하`].filter(Boolean).join(' ')
  const one = categorical ?? value
  return range || (one == null ? '값 없음' : `${one}${u}`)
}
export const momentOf = (at: string) => new Date(at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
