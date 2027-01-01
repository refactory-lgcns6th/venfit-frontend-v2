import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readEvents } from './sse.ts'

// 한 바이트씩 잘라 보내 한글과 줄바꿈이 중간에 끊겨도 되는지 봄
const read = async (text: string) => {
  const bytes = new TextEncoder().encode(text)
  const body = new ReadableStream<Uint8Array>({ start(c) { bytes.forEach((b) => c.enqueue(Uint8Array.of(b))); c.close() } })
  const events = []
  for await (const e of readEvents(body)) events.push(e)
  return events
}

test('잘린 조각을 이어 이벤트로 읽음', async () => {
  assert.deepEqual(await read('event: message.delta\ndata: {"text":"볼트"}\n\nevent: turn.completed\ndata: {}\n\n'), [
    { type: 'message.delta', data: { text: '볼트' } },
    { type: 'turn.completed', data: {} },
  ])
})

test('CRLF, 연결 유지용 주석, data 없는 이벤트를 받음', async () => {
  assert.deepEqual(await read(': ping\r\n\r\nevent:turn.completed\r\n\r\n'), [{ type: 'turn.completed', data: {} }])
})

test('끝맺지 못한 이벤트는 버림', async () => {
  assert.deepEqual(await read('event: turn.completed\ndata: {}'), [])
})
