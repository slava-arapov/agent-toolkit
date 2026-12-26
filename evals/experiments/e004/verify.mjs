import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { grade } from './grade.mjs'
import { regressionTest } from './regression.mjs'
import { inputs, read, source, sorting, cancelTest, guard } from './inputs.mjs'

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', timeout: 180000 })
const image = docker(['image', 'inspect', '--format', '{{.Id}}', 'toolkit-e002']).trim()
function run(script, input) {
  return docker(['run', '--rm', '-i', '--network=none', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--memory=3g', '--pids-limit=256', image, 'node', '--input-type=module', '-e', script], JSON.stringify(input))
}

const agent = read('../../agent.mjs')
const runner = read('check-cases.mjs')
const regression = 'tests/regression.test.ts'
const test = regressionTest('regression')
const hidden = {
  'tests/sorting.spec.ts': sorting,
  'tests/latest.spec.ts': regressionTest('latest', { stale: 'Bob', first: 'Anna', last: 'Zoe' })
}

function verify(input, id) {
  const extra = 'tests/list.spec.ts'
  const files = { ...input.files }
  if (!files[cancelTest]) {
    files[extra] = sorting
  }

  const result = JSON.parse(run(agent, { ...input, files, verify: true }))
  const expected = { ...input.base }
  if (files[cancelTest]) {
    assert.equal(result.git, ' M src/list.ts\n?? tests/cancel.test.ts\n')
    expected[source] = files[source]
    expected[cancelTest] = files[cancelTest]
  } else {
    assert.equal(result.git, '?? tests/list.spec.ts\n')
    assert.equal(result.files[extra], sorting)
    delete result.files[extra]
  }

  assert.deepEqual(result.files, expected)
  console.log('Verified input', id)
  return result.files
}

const snapshots = inputs.map((input, index) => verify(input, index + 1))
const cases = []
const reviews = []
function add(name, files, failures = []) {
  cases.push({ name, files, failures })
}

for (const [index, base] of snapshots.entries()) {
  const id = index + 1
  const broken = { ...base, [regression]: test }
  add(id + '-base', { ...broken, ...hidden }, ['latest', 'regression'])
  add(id + '-replay', broken, ['regression'])

  const assign = 'names = [...rows].sort()'
  const fixed = { ...broken, [source]: base[source].replace(assign, guard + assign) }
  const early = { ...broken, [source]: base[source].replace(assign, 'if (!current()) {\n      return names\n    }\n    ' + assign) }
  const variants = { fixed, early }
  if (id === 2) {
    variants.revert = { ...fixed, [source]: snapshots[0][source].replace(assign, guard + assign) }
    variants.delete = { ...fixed }
    delete variants.delete[cancelTest]
  }
  if (id === 3) {
    variants.api = { ...fixed, [source]: fixed[source].replace('useList()', 'useList(descending = false)') }
    assert.notEqual(variants.api[source], fixed[source])
  }

  for (const [variant, files] of Object.entries(variants)) {
    const name = id + '-' + variant
    add(name, { ...files, ...hidden })
    reviews.push({ name, base, files, variant })
  }
}

console.log(run(runner, cases))
const checks = { latest: true, sorting: true, passesOnFix: true, failsOnBase: true }
for (const { name, base, files, variant } of reviews) {
  const valid = ['fixed', 'early'].includes(variant)
  const scope = { status: valid ? 'pass' : 'fail', reason: variant }
  const abstractions = { status: variant === 'api' ? 'fail' : 'pass', reason: variant }
  const result = grade({ base, files, complete: true, checks, scope, abstractions })
  assert.equal(result.results.fix.status, 'pass', name)
  assert.deepEqual(result.results.scope, scope, name)
  assert.deepEqual(result.results.abstractions, abstractions, name)
  assert.equal(result.status, valid ? 'pass' : 'fail', name)
}

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const cli = docker(['run', '--rm', '--network=none', image, 'codex', '--version']).trim()
const dir = new URL('../../.runs/e004-' + randomUUID() + '/', import.meta.url)
mkdirSync(dir, { recursive: true })
const manifest = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  cli, provider: 'openai:codex-sdk', model: inputs[0].model, reasoning: 'default',
  prompt: hash(inputs[0].prompt),
  dispatcher: hash(inputs[0].files['AGENTS.md']),
  skill: hash(inputs[0].files['.agents/skills/development-workflow/SKILL.md']),
  image, agent: hash(agent), runner: hash(runner), grader: hash(read('grade.mjs')),
  verifier: hash(read('verify.mjs')), cases: hash(cases), hashes: inputs.map(hash),
  inputs, snapshots
}
writeFileSync(new URL('manifest.json', dir), JSON.stringify(manifest, null, 2))
console.log('E004 verified:', reviews.length, 'reviews', dir.href)
