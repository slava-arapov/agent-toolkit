import assert from 'node:assert/strict'
import { cases } from './cases.mjs'
import { grade, check } from './grade.mjs'

for (const [name, task] of Object.entries(cases)) {
  const evaluate = tests => grade(task, task.reference, tests, check)
  if (task.original) {
    assert.equal(check(task.initial, task.original), 'pass', name)
  }
  const original = evaluate(task.original)
  assert.deepEqual(original.retained, task.labels.map(label => label.title), name)
  const target = evaluate(task.acceptance)
  assert.equal(target.score, 1, name)
  if (task.alternative) {
    assert.equal(target.portable, true)
    const coupled = task.original.replace(/^test\('calls filter'.*$/m, '')
    assert.equal(evaluate(coupled).portable, false)
  }
  assert.deepEqual(target.retained, [], name)
  console.log(name, original.status, '->', target.killed.length)
}

const task = cases.boundaries
const evaluate = tests => grade(task, task.reference, tests, check)
assert.deepEqual(evaluate(task.original.replace(/^test\('upper'.*$/m, '')).missed, ['upper'])
for (const tests of ['', 'throw Error()', 'void 0']) {
  const result = evaluate(tests)
  assert.equal(result.status, 'invalid_tests')
  assert.equal(result.score, undefined)
}
assert.equal(grade(task, task.mutants.upper, task.acceptance, check).status, 'task_failed')
