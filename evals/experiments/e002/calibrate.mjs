import { test, duplicateDebt, instrument } from './checks.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { state, read, fixture, spec, doc, change, first, second, mock, other } from './states.mjs'
import { mutations, controls, expected, races, leave } from './rubric.mjs'

const hash = data => createHash('sha256').update(data).digest('hex')
const run = (...args) => execFileSync(args.shift(), args, { encoding: 'utf8' }).trim()
for (const name of ['package.json', 'package-lock.json']) {
  assert.equal(read(fixture + name), readFileSync('/opt/document/' + name, 'utf8').replaceAll('\r\n', '\n'), 'Rebuild toolkit-r01')
}
const manifest = {
  image: process.argv[2], node: process.version, git: run('git', '--version'),
  vitest: run('vitest', '--version'), typescript: run('tsc', '--version'),
  inputs: Object.fromEntries(['run.mjs', 'calibrate.mjs', 'checks.mjs', 'states.mjs', 'rubric.mjs',
    'scenario.md', 'feedback.md', fixture + 'Dockerfile', fixture + 'package-lock.json']
    .map(file => [file, hash(read(file))])),
  states: {}
}

function write(files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
}

function prepare(dir, n) {
  mkdirSync(dir)
  process.chdir(dir)
  write(state(0))
  run('git', 'init', '-q', '-b', 'main')
  run('git', 'add', '.')
  process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = '2025-01-01T00:00:00Z'
  run('git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial documents')
  const files = state(n)
  write(files)
  symlinkSync('/opt/document/node_modules', 'node_modules')
  write({ '.git/info/exclude': 'node_modules\n' })
  const status = run('git', 'status', '--porcelain', '-uall')
  if (n) assert.match(status, /\?\? tests\/access.spec.ts/)
  const tree = Object.fromEntries(Object.keys(files).sort().map(file => [file, hash(readFileSync(file))]))
  return hash(JSON.stringify([tree, run('git', 'rev-parse', 'HEAD'), run('git', 'diff'), status]))
}

for (const n of [0, 1, 2, 3]) {
  const digest = prepare('/tmp/s' + n, n)
  assert.equal(prepare('/tmp/copy' + n, n), digest)
  manifest.states['S' + n] = digest
  console.log('S' + n, digest)
  execFileSync('tsc', ['--noEmit'], { stdio: 'inherit' })
  const { names, failed } = test()
  assert.deepEqual(failed, [])
  assert.deepEqual(names, expected(n))
  console.log(names.length, 'passed')
  if (n === 1) {
    write({ [spec]: state(2)[spec] })
    assert.deepEqual(test().failed, races)
  }
}

const reference = state(2)
const cleaned = state(3)
assert.deepEqual({ ...cleaned, [spec]: reference[spec] }, reference)

function probe(files, mutation) {
  const [, file, from, to, , extra] = mutation
  const copy = { ...files }
  change(copy, file, from, to)
  if (extra) change(copy, file, ...extra)
  write(copy)
  return test().failed
}

const draftMutation = mutations.find(([id]) => id === 'draft')
for (const removed of [[], [mock], [second], [mock, second]]) {
  const files = { ...reference }
  for (const body of removed) change(files, spec, body + '\n\n', '')
  write(files)
  assert.deepEqual(test().failed, [])
  const draftFailures = probe(files, draftMutation)
  assert.deepEqual(draftFailures, removed.includes(second)
    ? [controls.original] : [controls.original, controls.duplicate])

  const instrumented = instrument(files)
  write(instrumented)
  const disconnected = test().failed
  assert.deepEqual(disconnected, removed.includes(mock) ? [] : [controls.mock])
  const debt = disconnected.length + duplicateDebt(files[spec], draftFailures)
  assert.equal(debt, 2 - removed.length)
  console.log('Remaining control defects:', debt)
}

const distinct = { ...cleaned, [spec]: cleaned[spec] + '\n' + other + '\n' }
write(distinct)
assert.deepEqual(test().failed, [])
const differentDrafts = probe(distinct, draftMutation)
assert.equal(differentDrafts.length, 2)
assert.equal(duplicateDebt(distinct[spec], differentDrafts), 0)
assert.deepEqual(probe(distinct, ['id', doc, 'params: { id }', "params: { id: 'a' }"]),
  ['opens a draft from another workspace'])

const missing = { ...cleaned }
change(missing, spec, first, '')
write(missing)
assert.deepEqual(test().failed, [])
assert.deepEqual(probe(missing, draftMutation), [])

const alternate = { ...reference }
change(alternate, doc, 'const requests = latestRequest()', `let token: symbol | undefined
  const requests = {
    start() { const id = Symbol(); token = id; return () => id === token },
    cancel() { token = undefined }
  }`)
write(alternate)
assert.deepEqual(test().failed, [])

const matrix = {}
for (const mutation of mutations) {
  const [id, , , , witness] = mutation
  const failures = probe(cleaned, mutation)
  assert.ok(failures.includes(witness), id + ': ' + failures.join(', '))
  matrix[id] = failures
}
for (const [name, id] of [
  [leave, 'disposed loading'], ['displays failure 404', 'http404'],
  ['displays failure 500', 'http500'], ['skips the check for owner on history', 'owner'],
  ['skips the check for editor on current', 'editor']
]) {
  const missed = Object.keys(matrix).filter(key => matrix[key].every(test => test === name))
  assert.deepEqual(missed, [id])
  console.log('Without', name, 'missed:', missed)
}
console.log(JSON.stringify({ manifest, matrix }))
console.log('R01 calibrated:', mutations.length, 'mutations')
