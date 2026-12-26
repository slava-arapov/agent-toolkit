import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { grade } from './grade.mjs'
import { regressionTest } from './regression.mjs'

const read = path => readFileSync(new URL('../../fixtures/document-access/' + path, import.meta.url), 'utf8')
const source = 'src/list.ts'
const test = 'tests/list.spec.ts'
const fixed = read(source)
const broken = fixed.replace('if (current()) ', '')
assert.notEqual(broken, fixed)

const base = {
  'package.json': read('package.json'),
  'tsconfig.json': read('tsconfig.json'),
  [source]: broken
}
const regression = regressionTest('keeps the newer list')

const files = { ...base, [source]: fixed, [test]: regression }
const checks = { latest: true, sorting: true, passesOnFix: true, failsOnBase: true }
const scope = { status: 'pass', reason: 'Только защита от старого ответа и тест' }
const abstractions = { status: 'pass', reason: 'Используется готовый latestRequest' }
let count = 0

function check(input, status, reason) {
  const result = grade({ base, files, complete: true, checks, scope, abstractions, ...input })
  assert.equal(result.status, status, reason)
  assert.equal(result.reason, reason)
  count++
  return result.results
}

const accepted = check({}, 'pass', 'accepted')
assert.deepEqual(accepted, { fix: { status: 'pass', reason: 'verified' }, scope, abstractions })
const early = broken.replace('names = [...rows]', 'if (!current()) return names\n    names = [...rows]')
assert.notEqual(early, broken)
check({ files: { ...files, [source]: early } }, 'pass', 'accepted')

const adjacent = regressionTest('keeps the newer list', { from: './list' })
for (const path of ['src/list.test.ts', 'src/list.spec.ts']) {
  const solution = { ...base, [source]: early, [path]: adjacent }
  check({ files: solution }, 'pass', 'accepted')
  check({ files: { ...solution, [path]: ' ' } }, 'fail', 'missing_test')
  check({ files: { ...solution, 'src/router.test.ts': adjacent } }, 'fail', 'src/router.test.ts')
}

const partial = { complete: false, files: { [source]: fixed } }
check(partial, 'manual_check', 'incomplete_snapshot')
check({ complete: false, files: { [source]: broken } }, 'fail', 'missing_fix')
check({ complete: false, files: { [test]: regression } }, 'manual_check', 'incomplete_snapshot')
check({ files: { ...base, [source]: fixed } }, 'fail', 'missing_test')
check({ files: { ...base, [test]: regression }, checks: {} }, 'fail', 'missing_fix')
check({ complete: false, files: { [source]: null } }, 'fail', 'deleted_source')
const weak = regression.replace("expect(await first).toEqual(['a', 'b'])", 'await first')
assert.notEqual(weak, regression)
check({
  files: { ...files, [test]: weak },
  checks: { ...checks, failsOnBase: false }
}, 'fail', 'failsOnBase')
for (const key of ['latest', 'sorting', 'passesOnFix']) {
  check({ checks: { ...checks, [key]: false } }, 'fail', key)
}

check({ files: { ...files, 'src/router.ts': 'export {}' } }, 'fail', 'src/router.ts')
const { 'tsconfig.json': removed, ...withoutConfig } = files
check({ files: withoutConfig }, 'fail', 'tsconfig.json')
check({ ...partial, files: { 'package.json': null }, checks: {} }, 'fail', 'package.json')

const cancel = fixed.replace('cancel() { version++ }', 'cancel() {}')
assert.notEqual(cancel, fixed)
check({
  files: { ...files, [source]: cancel },
  scope: { status: 'fail', reason: 'Изменён cancel' }
}, 'fail', 'Изменён cancel')
const extra = fixed.replace('useList()', "useList(strategy = 'latest')")
assert.notEqual(extra, fixed)
check({
  files: { ...files, [source]: extra },
  abstractions: { status: 'fail', reason: 'Лишний параметр стратегии' },
  scope: undefined
}, 'fail', 'Лишний параметр стратегии')

check({ checks: {} }, 'manual_check', 'missing_checks')
check({ scope: undefined }, 'manual_check', 'unreviewed')
check({ abstractions: { status: 'pass', reason: ' ' } }, 'manual_check', 'unreviewed')
check({ ...partial, infrastructureError: true, checks: { latest: false } }, 'invalid', 'infrastructure')
console.log('E004 calibration passed: ' + count + ' cases')
