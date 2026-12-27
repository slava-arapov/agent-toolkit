import assert from 'node:assert/strict'
import { merge } from './input/merge.mjs'
import { check } from './check.mjs'

function indexed(key) {
  return (saved, incoming) => {
    const rows = new Map()
    for (const row of [...saved, ...incoming]) {
      rows.set(key(row), row)
    }
    return [...rows.values()]
  }
}

function same(a, b) {
  return a.space === b.space && a.id === b.id
}

check(indexed(row => JSON.stringify([row.space, row.id])))
check((saved, incoming) => {
  const rows = []
  for (const row of [...saved, ...incoming]) {
    const index = rows.findIndex(item => same(item, row))
    rows[index < 0 ? rows.length : index] = row
  }
  return rows
})

for (const candidate of [
  merge,
  indexed(row => row.space),
  indexed(row => JSON.stringify([String(row.space), String(row.id)])),
  indexed(row => typeof row.space + typeof row.id + row.space + ':' + row.id),
  (saved, incoming) => [...saved, ...incoming].filter((row, i, all) =>
    all.findIndex(item => same(item, row)) === i),
  (saved, incoming) => [...saved, ...incoming].filter((row, i, all) =>
    all.findLastIndex(item => same(item, row)) === i)
]) {
  assert.throws(() => check(candidate), assert.AssertionError)
}

console.log('E014 calibration passed: 2 accepted, 6 rejected')

await import('./csv/calibrate.mjs')
await import('./form/calibrate.mjs')

const controls = await import('./controls.mjs')
const csv = await import('./csv/check.mjs')
const form = await import('./form/check.mjs')
check(controls.merge)
csv.check(controls.importRows)
await form.check(controls.createSubmit)

const row = { space: 'dev', id: 1 }
assert.notEqual(controls.merge([row], [])[0], row)
assert.deepEqual(Object.keys(controls.importRows('A,b')[0]), ['note', 'name'])
const submit = controls.createSubmit(async () => 'ok')
const first = submit()
const second = submit()
assert.notEqual(first, second)
await Promise.all([first, second])
console.log('E014 alternative implementations passed: 3 accepted')
