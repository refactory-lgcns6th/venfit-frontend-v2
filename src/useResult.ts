import { useEffect, useRef } from 'react'

// 카드 안의 버튼을 누른 결과. 누른 버튼이 사라지거나 막혀도 초점이 카드에 남고, 카드가 길어도 결과가 보임
export function useResult<T extends HTMLElement = HTMLDivElement>(result: unknown) {
  const box = useRef<T>(null)
  const live = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!result) return
    if (document.activeElement === document.body || box.current!.contains(document.activeElement)) box.current!.focus({ preventScroll: true })
    live.current!.scrollIntoView({ block: 'nearest' })
  }, [result])
  return { box, live }
}
