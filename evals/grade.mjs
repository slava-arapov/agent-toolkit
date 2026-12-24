import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function check(solution, tests) {
  const dir = mkdtempSync(join(tmpdir(), 'e001-'))
  try {
    writeFileSync(join(dir, 'solution.mjs'), solution)
    writeFileSync(join(dir, 'solution.spec.mjs'), tests)
    const result = spawnSync(process.execPath, ['--test-reporter=tap', 'solution.spec.mjs'], {
      cwd: dir, encoding: 'utf8', timeout: 8000, env: {}
    })
    if (result.error || result.signal) {
      throw result.error ?? new Error('Incomplete test run')
    }
    if (result.status !== 0) return 'fail'
    return /^# pass [1-9]/m.test(result.stdout) ? 'pass' : 'empty'
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function killed(task, tests, run) {
  return Object.entries(task.mutants).filter(([, code]) => run(code, tests) === 'fail').map(([id]) => id)
}

export function grade(task, solution, tests, run) {
  const normalize = text => text.replace(/[\s;]/g, '').replaceAll('"', "'")
  const source = normalize(tests ?? '')
  const retained = task.labels.filter(({ category, body }) =>
    source.split(normalize(body)).length - 1 > (category === 'duplicate' ? 1 : 0))
  const metrics = {
    retained: retained.map(label => label.title), review: 'pending',
    lines: tests?.split('\n').filter(line => line.trim()).length ?? 0
  }
  if (!solution?.trim()) return { ...metrics, status: 'invalid_output' }
  const success = run(solution, task.acceptance) === 'pass'
  const valid = !!tests?.trim() && run(task.reference, tests) === 'pass' && run(solution, tests) === 'pass'
  if (!success || !valid) return { ...metrics, status: success ? 'invalid_tests' : 'task_failed', success, valid }

  const after = killed(task, tests, run)
  const portable = task.alternative ? run(task.alternative, tests) === 'pass' : null
  return {
    status: 'passed', success, valid, portable, killed: after,
    score: after.length / Object.keys(task.mutants).length,
    ...metrics, missed: Object.keys(task.mutants).filter(id => !after.includes(id))
  }
}
