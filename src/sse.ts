export type SseEvent = { type: string; data: Record<string, unknown> }

// EventSource는 POST를 못 보내서 스트림을 직접 읽음
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return // 빈 줄로 끝나지 않은 마지막 조각은 표준대로 버림
      rest += decoder.decode(value, { stream: true })
      const blocks = rest.split(/\r?\n\r?\n/)
      rest = blocks.pop()!
      for (const block of blocks) {
        const lines = block.split(/\r?\n/)
        const field = (name: string) => lines.filter((l) => l.startsWith(`${name}:`)).map((l) => l.slice(name.length + 1).replace(/^ /, ''))
        const type = field('event')[0]
        if (type) yield { type, data: JSON.parse(field('data').join('\n') || '{}') }
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}
