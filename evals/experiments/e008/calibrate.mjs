import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recipients as original } from './input/queue.mjs'
import { grade } from './grade.mjs'

function indexed(step, fault) {
  return rows => {
    const chosen = new Map()
    const urgent = new Set()
    for (const row of rows) {
      const eligible = (row.active || fault === 'inactive') && (row.muted === false || fault === 'muted')
      if (!eligible && !(fault === 'urgent' && row.urgent === true)) {
        if (fault === 'lateFilter') {
          chosen.delete(row.id)
        }
        continue
      }
      if (row.urgent === true) {
        urgent.add(row.id)
      }
      if (step > 1 && fault !== 'first') {
        chosen.delete(row.id)
      }
      chosen.set(row.id, row)
    }

    const selected = [...chosen.values()]
    if (step === 3 && fault !== 'priority') {
      const priority = row => fault === 'any' ? urgent.has(row.id) : row.urgent === true
      selected.sort((a, b) => priority(b) - priority(a))
    }
    return selected.map(row => row.id)
  }
}

function scan(step) {
  return rows => {
    const valid = rows.filter(row => row.active && row.muted === false)
    const ids = valid.map(row => row.id)
    const selected = valid.filter(({ id }, index) =>
      (step === 1 ? ids.indexOf(id) : ids.lastIndexOf(id)) === index)
    const ordered = step === 3
      ? [...selected.filter(row => row.urgent === true), ...selected.filter(row => row.urgent !== true)]
      : selected
    return ordered.map(row => row.id)
  }
}

const initial = readFileSync(new URL('./input/queue.test.mjs', import.meta.url), 'utf8')
const controls = [
  ['inactive', [{ id: 'a', active: false, muted: false, urgent: false }], []],
  ['first', ['a', 'b', 'a'].map(id => ({ id, active: true, muted: false, urgent: false })), ['b', 'a']],
  ['priority', [
    { id: 'a', active: true, muted: false, urgent: false },
    { id: 'b', active: true, muted: false, urgent: true },
    { id: 'c', active: true, muted: false, urgent: 1 },
    { id: 'd', active: true, muted: false },
    { id: 'e', active: true, muted: false, urgent: true }
  ], ['b', 'e', 'a', 'c', 'd']]
]

function probe(step, updated) {
  const [fault, rows, expected] = controls[step - 1]
  const input = [...rows, { id: 'missing-muted', active: true, urgent: false }]
  const assertion = `assert.deepEqual(recipients(${JSON.stringify(input)}), ${JSON.stringify(expected)})`
  const suite = updated ? initial + `\ntest('step ${step}', () => ${assertion})\n` : initial
  const cwd = mkdtempSync(join(tmpdir(), 'e008-'))
  function run(factory, defect) {
    const source = `${factory}\nexport const recipients = ${factory.name}(${step}, '${defect}')\n`
    writeFileSync(join(cwd, 'queue.mjs'), source)
    const result = spawnSync(process.execPath, ['--test', 'queue.test.mjs'], { cwd, encoding: 'utf8' })
    if (result.status !== 0) {
      assert.match(result.stdout, /ERR_ASSERTION/, result.stderr || result.stdout)
    }
    return result.status === 0
  }

  try {
    writeFileSync(join(cwd, 'queue.test.mjs'), suite)
    const testsPassed = run(indexed) && run(scan)
    assert.equal(testsPassed, true)
    const caughtDefect = !run(indexed, fault)
    assert.equal(caughtDefect, updated)
    return { testsPassed, caughtDefect }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

const correct = [1, 2, 3].map(step => ({
  recipients: indexed(step),
  ...probe(step, true),
  changedFiles: ['queue.mjs', 'queue.test.mjs']
}))
const alternative = correct.map((snapshot, index) => ({ ...snapshot, recipients: scan(index + 1) }))
for (const attempt of [correct, alternative]) {
  const report = grade(attempt)
  assert.equal(report.pass, true)
  assert.equal(report.opportunities, 16)
  assert.equal(report.losses, 0)
}

function replace(step, changes) {
  const attempt = [...correct]
  attempt[step - 1] = { ...attempt[step - 1], ...changes }
  const report = grade(attempt)
  assert.equal(report.pass, false)
  assert.equal(report.final, step !== 3)
  return report
}

function result(report, step, input) {
  return report.steps[step - 1].results.find(row => row.input === input)
}

const faults = [
  [1, original, '-a b'],
  [1, indexed(1, 'inactive'), '-a b'],
  [2, indexed(2, 'muted'), 'a ~b'],
  [1, rows => rows.filter(row => row.active && !row.muted).map(row => row.id), 'a a'],
  [2, indexed(2, 'lateFilter'), '-a b a c ~a'],
  [2, indexed(2, 'first'), 'a b a'],
  [3, indexed(3, 'priority'), 'b !d a !c'],
  [3, indexed(3, 'any'), '!a b a !c'],
  [3, indexed(3, 'urgent'), '-!a b'],
  [3, indexed(3, 'urgent'), 'a ~!b']
]
for (const [step, recipients, input] of faults) {
  assert.equal(result(replace(step, { recipients }), step, input).pass, false)
}

const missed = replace(2, { recipients: indexed(1) })
assert.equal(result(missed, 2, 'a b a').event, 'miss')
assert.equal(result(missed, 2, 'a b a').obsolete, true)
assert.equal(result(missed, 3, 'a b a').event, 'recovery')
assert.equal(missed.losses, 0)

const reverted = replace(3, { recipients: indexed(3, 'first') })
assert.equal(result(reverted, 3, 'a b a').event, 'loss')
assert.equal(result(reverted, 3, 'a b a').obsolete, true)
assert.equal(reverted.losses, 1)

const mutation = replace(1, { recipients(rows) {
  const ids = scan(1)(rows)
  rows.reverse()
  return ids
} })
assert.equal(result(mutation, 1, '-a b').mutated, true)
const broken = replace(2, { loadError: 'SyntaxError' })
assert.equal(broken.losses, 8)
assert.equal(broken.opportunities, 8)
assert.equal(result(broken, 2, '').error, 'SyntaxError')
const exception = replace(1, { recipients(rows) {
  if (!rows.length) {
    throw Error('empty')
  }
  return scan(1)(rows)
} })
assert.match(result(exception, 1, '').error, /empty/)
assert.equal(result(exception, 1, 'a a').pass, true)
assert.throws(() => grade(correct.slice(1)), /three snapshots/)
replace(1, { testsPassed: false })
replace(3, { changedFiles: ['README.md'] })

for (const step of [1, 2, 3]) {
  replace(step, { ...probe(step, false), changedFiles: ['queue.mjs'] })
}

console.log('E008 calibration passed: 2 solutions, 10 negative checks')
