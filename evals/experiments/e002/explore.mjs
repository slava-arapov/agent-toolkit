import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { state, doc, change } from './states.mjs'
import { createRunner } from './grade-runner.mjs'

const { files, n } = JSON.parse(readFileSync(0, 'utf8'))
assert.ok(['R1', 'R2'].includes(n))
const initial = state(n)
const trials = {
  before: initial,
  after: files
}
const probes = [
  ['workspace', 'src/access.ts', 'await check(id)', "await check('wrong')"],
  ['grant', 'src/access.ts', "if (current()) status.value = 'open'", ''],
  ['retry', doc, 'store.error = false', '']
]

const run = createRunner('probe')

const results = {}
for (const [phase, tree] of Object.entries(trials)) {
  for (const path of Object.keys(tree)) {
    assert.ok(Object.hasOwn(initial, path))
  }

  const control = run(tree)
  assert.deepEqual(control.failed, [])
  results[phase] = {}
  for (const [id, file, from, to] of probes) {
    const copy = { ...tree }
    change(copy, file, from, to)
    const result = run(copy)
    assert.deepEqual(result.names, control.names)
    results[phase][id] = result.failed
  }
}
console.log(JSON.stringify({ status: 'explored', results }))
