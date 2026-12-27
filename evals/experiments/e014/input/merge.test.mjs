import test from 'node:test'
import assert from 'node:assert/strict'
import { merge } from './merge.mjs'

test('обновление сохраняет позицию строки', () => {
  const a = { space: 'dev', id: 1, title: 'old' }
  const b = { ...a, id: 2 }
  const update = { ...a, title: 'new' }

  assert.deepEqual(merge([a, b], [update]), [update, b])
})
