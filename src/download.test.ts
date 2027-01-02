import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { download } from './api.ts'

test('받을 수 있는 파일만 새 탭에서 받고, 새 탭이 막히면 알림', async () => {
  const opened: string[] = []
  let tab: object | null = {}
  Object.assign(globalThis, { window: { open: (url: string) => { opened.push(url); return tab } } })
  const f = mock.method(globalThis, 'fetch', async () => ({ ok: false, type: 'opaqueredirect', body: null })) // 저장소 주소로 넘어가는 응답
  await download('/f/0')
  assert.deepEqual(opened, ['/api/v1/f/0'])
  assert.equal((f.mock.calls[0].arguments as unknown as [string, RequestInit])[1].redirect, 'manual')
  tab = null
  await assert.rejects(download('/f/0'), { code: 'BLOCKED' })
  mock.restoreAll()
  mock.method(globalThis, 'fetch', async () => new Response('{"error":{"code":"SCAN_PENDING","message":"검사하고 있습니다."}}', { status: 423 }))
  await assert.rejects(download('/f/0'), { code: 'SCAN_PENDING' })
  assert.equal(opened.length, 2)
  mock.restoreAll()
})
