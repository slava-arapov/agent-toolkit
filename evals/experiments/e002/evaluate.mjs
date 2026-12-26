import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { state, read } from './states.mjs'
import { races } from './rubric.mjs'

const hash = data => createHash('sha256').update(data).digest('hex')
const [run, mode] = process.argv.slice(2)
const explore = mode === '--explore'
if (mode && !explore) throw Error('Expected --explore')
if (!/^e002-[0-9a-f-]{36}$/.test(run)) throw Error('Expected E002 run ID')
const dir = resolve(import.meta.dirname, '../../.runs', run)
const load = name => JSON.parse(readFileSync(dir + '/' + name + '.json', 'utf8'))
const manifest = load('manifest')
const n = { S1: 1, S2: 2, R1: 'R1', R2: 'R2', booking: 'booking', cache: 'cache' }[manifest.state]
const cache = n === 'cache'
const booking = n === 'booking'
if (explore && !['R1', 'R2'].includes(n)) throw Error('Extra probes require R1 or R2')
if (manifest.input !== hash(JSON.stringify({ base: state(cache ? 'cache' : booking ? 'booking-base' : 0), initial: state(n) }))) throw Error('Fixture mismatch')
const script = cache ? 'cache-grade.mjs' : booking ? 'booking-grade.mjs' : explore ? 'explore.mjs' : 'grade.mjs'
const inputs = cache ? [script, 'grade-runner.mjs', 'checks.mjs', 'states.mjs', 'cache/gold.txt']
  : booking ? [script, 'grade-runner.mjs', 'checks.mjs', 'states.mjs', 'booking/gold.txt']
  : [script, 'checks.mjs', 'states.mjs', 'rubric.mjs', 'patches/races.txt']
const report = { evaluator: hash(JSON.stringify(inputs.map(read))), rows: [] }
for (const row of load('comparison')) {
  if (!['awaiting_evaluation', 'verified'].includes(row.status)) continue
  if (!['baseline', 'candidate', 'F', 'F+', 'E', 'F2'].includes(row.arm)) throw Error('Unknown arm')
  const { files } = load(row.arm)
  const name = 'grade-' + randomUUID()
  const mounts = ['experiments/e002', 'fixtures/document-access'].flatMap(path => [
    '--mount', 'type=bind,source=' + resolve(import.meta.dirname, '../..', path) + ',target=/inputs/' + path + ',readonly'
  ])
  let result
  try {
    result = JSON.parse(execFileSync('docker', ['run', '--rm', '-i', '--name', name, '--network=none',
      '--read-only', '--tmpfs', '/tmp:exec,size=256m', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--memory=2g', '--pids-limit=256', ...mounts, manifest.image,
      'node', '/inputs/experiments/e002/' + script], {
      input: JSON.stringify({ files, n, verify: manifest.verify }), timeout: 180000, encoding: 'utf8'
    }))
  } catch (error) {
    if (error.code === 'ETIMEDOUT') execFileSync('docker', ['rm', '-f', name])
    result = { status: 'infrastructure_error', reason: error.code ?? error.status }
  }
  report.rows.push({ arm: row.arm, ...result })
  writeFileSync(dir + (explore ? '/exploration.json' : '/evaluation.json'), JSON.stringify(report, null, 2))
  if (explore) {
    console.log(row.arm, result.status, result.results)
    if (result.status !== 'explored') process.exitCode = 1
    continue
  }
  console.log(row.arm, result.status, result.detected, result.missed, result.controls)
  if (cache) {
    if (manifest.verify ? !result.target || !result.alternative : result.status === 'infrastructure_error') {
      process.exitCode = 1
    }
  } else if (booking) {
    if (result.status !== 'evaluated' || (manifest.verify && !result.target)) process.exitCode = 1
  } else if (manifest.verify && n === 1) {
    if (result.status !== 'task_failed' || JSON.stringify(result.hidden.failed) !== JSON.stringify(races)
        || !result.own.types || result.own.failed.length || result.control.failed.length) process.exitCode = 1
  } else if (result.status !== 'evaluated' || (manifest.verify &&
    (result.missed.length || result.controls.duplicates !== 1 || result.controls.disconnected?.length !== 1))) {
    process.exitCode = 1
  }
}
if (!report.rows.length) throw Error('No completed trials')
