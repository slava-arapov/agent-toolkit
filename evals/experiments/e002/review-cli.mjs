import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const { values } = parseArgs({ options: {
  auth: { type: 'string' }, method: { type: 'string', default: 'F2' },
  scenario: { type: 'string', default: 'R02' }, workflow: { type: 'string' }
} })
const runs = resolve(import.meta.dirname, '../../.runs')
function run(file, args) {
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, file), ...args], {
    stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8'
  })
  if (result.error) throw result.error
  process.stdout.write(result.stdout)
  if (result.status !== 0) process.exit(result.status ?? 1)
  return result.stdout
}

if (!['R02', 'R03'].includes(values.scenario)) {
  throw Error('Expected R02 or R03')
}
const args = [values.scenario === 'R03' ? '--cache' : '--booking', '--method', values.method]
if (values.workflow) args.push('--workflow', values.workflow)
if (values.auth) args.push('--auth', values.auth)
else args.push('--verify')
const id = run('compare.mjs', args).match(/e002-[0-9a-f-]{36}/)?.[0]
if (!id) throw Error('Missing run ID')
run('evaluate.mjs', [id])
if (values.auth) run('summary.mjs', [id])
else {
  const [row] = JSON.parse(readFileSync(resolve(runs, id, 'evaluation.json'), 'utf8')).rows
  console.log(values.scenario + ' calibration passed:', row.detected, '→', row.target.detected,
    ...(row.alternative ? ['/', row.alternative.detected] : []))
}
