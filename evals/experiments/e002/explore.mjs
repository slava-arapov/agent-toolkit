import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { state, doc, change } from './states.mjs'
import { test } from './checks.mjs'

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

function run(tree) {
  process.chdir(mkdtempSync('/tmp/probe-'))
  for (const [path, content] of Object.entries(tree)) {
    assert.ok(Object.hasOwn(initial, path))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  symlinkSync('/opt/document/node_modules', 'node_modules')
  return test()
}

const results = {}
for (const [phase, tree] of Object.entries(trials)) {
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
