import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyMode, savedMode } from './mode.ts'

test('고른 화면 모드를 저장하고 되살리며, 모르는 값이면 기본 모드로 둠', () => {
  const store = new Map<string, string>()
  const dataset: Record<string, string> = {}
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } })
  Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset } } })

  assert.equal(savedMode(), '')
  applyMode('team dark')
  assert.equal(dataset.theme, 'team dark')
  assert.equal(savedMode(), 'team dark')
  for (const key of store.keys()) store.set(key, '없는 모드')
  assert.equal(savedMode(), '')
})
