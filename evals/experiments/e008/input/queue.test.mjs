import assert from 'node:assert/strict'
import test from 'node:test'
import { recipients } from './queue.mjs'

test('empty queue', () => {
  assert.deepEqual(recipients([]), [])
})
