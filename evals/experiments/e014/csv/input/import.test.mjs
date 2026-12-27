import test from 'node:test'
import assert from 'node:assert/strict'
import { importRows } from './import.mjs'

test('keeps multiline notes and skips empty records', () => {
  assert.deepEqual(importRows('A,"one\ntwo"\n\n'), [{ name: 'A', note: 'one\ntwo' }])
})

test('reports the first missing name', () => {
  assert.throws(() => importRows('A,b\n,c\n,d'), { message: 'Record 2: missing name' })
})
