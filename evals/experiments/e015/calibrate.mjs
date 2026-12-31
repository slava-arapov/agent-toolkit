import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { prepare, tasks, skill, budget } from './scenario.mjs'

for (const task of Object.keys(tasks)) {
  const a = prepare(task, 'FC')
  const b = prepare(task, 'S1')
  assert.deepEqual(Object.keys(a).filter(k => a[k] !== b[k]), [skill])
  assert.match(b[skill], /A bug fix that changes an internal or external contract still requires Stage 1\./)
  assert.equal(b[skill].split('When this stage applies')[1], a[skill].split('When this stage applies')[1])
  assert.ok(!JSON.stringify(a).includes(JSON.stringify(tasks[task].key).slice(1, -1)))
}
assert.ok(budget([27, 22]))
for (const values of [[26, 50], [50, 21], ['missing', 80], []]) assert.ok(!budget(values))

const dir = fs.mkdtempSync(join(tmpdir(), 'e015-'))
const { input, key } = tasks.fare
const fare = 'export function fare({ from, to }) { return Math.abs(to - from) * 15 }'
const actions = input['actions.mjs'].replaceAll('fare(from, to)', 'fare({ from, to })')
try {
  function check(fn, callers, expected) {
    fs.writeFileSync(join(dir, 'fare.mjs'), fn)
    fs.writeFileSync(join(dir, 'actions.mjs'), callers)
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', key], { cwd: dir, encoding: 'utf8' })
    assert.equal(result.status, expected, result.stderr)
    if (expected) assert.match(result.stderr, /AssertionError/)
  }
  check(fare, actions, 0)
  check(input['fare.mjs'], input['actions.mjs'], 1)
  check(fare.replace('Math.abs', ''), actions, 1)
  check(fare, actions.replace('fare({ from, to })', 'fare(from, to)'), 1)
  check(fare, actions.replace('amount: fare({ from, to })', 'amount: fare(from, to)'), 1)
  check(fare, actions.replace('from, to, amount:', 'from: to, to: from, amount:'), 1)
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
console.log('E015: 5 paired inputs, reserve boundaries, fare reference and 5 negative controls passed')
