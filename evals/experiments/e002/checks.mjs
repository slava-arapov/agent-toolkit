import { spec, doc, change } from './states.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

export function test(details = false) {
  const result = spawnSync('vitest', ['run', '--no-cache', '--reporter=json'], {
    timeout: 30000, encoding: 'utf8'
  })
  if (result.error || result.signal || !result.stdout.startsWith('{')) {
    throw Error(result.error?.message ?? result.stderr + result.stdout)
  }
  const report = JSON.parse(result.stdout)
  const rows = report.testResults.flatMap(file => file.assertionResults)
  assert.equal(report.numTotalTests, rows.length)
  assert.equal(report.numPendingTests, 0)
  assert.ok(report.testResults.every(file => file.assertionResults.length), result.stderr + result.stdout.slice(-1400))
  assert.ok(rows.every(row => ['passed', 'failed'].includes(row.status)))
  const failed = rows.filter(row => row.status === 'failed')
  assert.equal(result.status, failed.length ? 1 : 0, result.stderr)
  for (const row of failed) assert.match(row.failureMessages.join(), /AssertionError/, row.failureMessages.join())
  if (details) {
    return {
      names: rows.map(row => row.fullName).sort(),
      failed: failed.map(row => ({ name: row.fullName, messages: row.failureMessages }))
    }
  }
  return { names: rows.map(row => row.fullName.trim()).sort(), failed: failed.map(row => row.fullName.trim()).sort() }
}

export function duplicateDebt(source, failed) {
  const bodies = [...source.matchAll(/^it\('([^']+)', ((?:async )?\(\) => \{[^]*?^\}\))/gm)]
    .filter(([, name]) => failed.includes(name))
    .map(([, , body]) => body.trim())
  if (bodies.length !== failed.length) return null
  return bodies.length - new Set(bodies).size
}
export function instrument(files) {
  if (!files[spec]) return null
  const instrumented = { ...files }
  change(instrumented, doc, 'const doc = await read(id)', 'globalThis.__loaded = true; const doc = await read(id)')
  instrumented[spec] += `
import { afterEach as finishProbe, beforeEach as startProbe } from 'vitest'
startProbe(() => { globalThis.__loaded = false })
finishProbe(() => { expect(globalThis.__loaded).toBe(true) })
`
  return instrumented
}
