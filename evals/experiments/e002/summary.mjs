import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const runs = process.argv.slice(2)
if (!runs.length) throw Error('Expected one or more E002 run IDs')
const rows = []
let contract
for (const id of runs) {
  if (!/^e002-[0-9a-f-]{36}$/.test(id)) throw Error('Invalid run ID')
  const dir = resolve(import.meta.dirname, '../../.runs', id)
  const load = name => JSON.parse(readFileSync(dir + '/' + name + '.json', 'utf8'))
  const m = load('manifest')
  if (m.verify) throw Error('Exclude calibration runs')
  const evaluation = load('evaluation')
  const key = JSON.stringify([m.state, m.input, m.dispatcher, m.prompt, m.image, m.model, evaluation.evaluator])
  if (contract && key !== contract) throw Error('Different experiment conditions')
  contract = key
  const attempts = load('comparison')
  for (const { arm } of m.variants.filter(v => v.arm !== 'reviewer')) {
    const stages = attempts.filter(a => a.arm === arm || arm === 'E' && a.arm === 'reviewer')
    const result = evaluation.rows.find(r => r.arm === arm)
    const sum = f => stages.length && stages.every(s => Number.isFinite(f(s)))
      ? stages.reduce((n, s) => n + f(s), 0) : null
    const row = { run: id.slice(5, 13), arm,
      status: result?.status ?? stages.at(-1)?.status ?? 'not_started',
      tokens: sum(s => s.tokens?.total),
      uncached: sum(s => s.tokens?.total - s.tokens?.cached),
      ms: sum(s => s.elapsedMs) }
    if (m.state === 'cache') {
      if (result?.status === 'evaluated') {
        row.retainedProvisional = (5 - result.lost.length) + '/5'
        row.closedProvisional = result.closed.length + '/4'
        row.missed = result.missed.join(', ')
        row.status = result.missed.length ? 'regression' : 'manual_check'
      }
      process.exitCode = row.status === 'manual_check' && process.exitCode !== 1 ? 2 : 1
      rows.push(row)
      continue
    }
    if (result?.status === 'evaluated') {
      const { missed, controls, portable, unrelated } = result
      Object.assign(row, {
        tests: result.own.names.length, missed: missed.join(', ') || '—',
        disconnected: controls.disconnected?.length ?? '?', duplicates: controls.duplicates ?? '?',
        portable, unrelated: unrelated ?? false
      })
      const failed = missed.length || !portable || unrelated || controls.disconnected?.length || controls.duplicates
      row.status = failed ? 'regression' :
        controls.duplicates == null || !controls.disconnected ? 'manual_check' : 'checks_passed'
    }
    if (row.status !== 'checks_passed') process.exitCode = 1
    rows.push(row)
  }
}
console.table(rows)
