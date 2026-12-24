import fs from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test, duplicateDebt, instrument } from './checks.mjs'
import { state, change, doc, spec } from './states.mjs'
import { mutations } from './rubric.mjs'

const { files, n } = JSON.parse(fs.readFileSync(0, 'utf8'))
const initial = state(n)
const reference = state(3)
const only = (tree, prefix) => Object.fromEntries(Object.entries(tree).filter(([p]) => p.startsWith(prefix)))
const metadata = Object.fromEntries(['package.json', 'tsconfig.json'].map(p => [p, initial[p]]))
const tests = only(files, 'tests/')
const solution = only(files, 'src/')
const canonical = only(reference, 'src/')
const changed = [...new Set([...Object.keys(files), ...Object.keys(initial)])]
  .filter(p => initial[p] !== files[p])

function check(tree, types = false) {
  const dir = fs.mkdtempSync('/tmp/check-')
  process.chdir(dir)
  for (const [file, text] of Object.entries({ ...metadata, ...tree })) {
    fs.mkdirSync(dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  fs.symlinkSync('/opt/document/node_modules', 'node_modules')
  const result = test()
  if (types) {
    const tsc = spawnSync('tsc', ['--noEmit'], { timeout: 30000, encoding: 'utf8' })
    if (tsc.error || tsc.signal) throw Error('Incomplete type check')
    result.types = tsc.status === 0
    if (!result.types) result.diagnostics = tsc.stdout.slice(0, 1000)
  }
  return result
}

function evaluate() {
  const metrics = { changed, review: 'pending', unrelated: changed.includes('tests/list.spec.ts') }
  if (Object.entries(files).some(([p, text]) => typeof text !== 'string' ||
      !/^[\w.\-/]+$/.test(p) || p.split('/').some(s => !s || s === '.' || s === '..'))) {
    return { ...metrics, status: 'invalid_snapshot' }
  }
  const outside = changed.filter(p => !p.startsWith('tests/') && !p.startsWith('src/'))
  outside.push(...Object.keys(solution).filter(p => /\.(test|spec)\./.test(p)))
  if (outside.length) return { ...metrics, status: 'unsupported_changes', outside }
  const hidden = check({ ...solution, ...only(reference, 'tests/') })
  const own = check({ ...solution, ...tests }, true)
  const control = check({ ...canonical, ...tests })
  Object.assign(metrics, { hidden, own, control })
  if (hidden.failed.length || !own.types) return { ...metrics, status: 'task_failed' }
  if (own.failed.length || control.failed.length || !control.names.length) return { ...metrics, status: 'invalid_tests' }

  const alternate = { ...canonical }
  change(alternate, doc, 'const requests = latestRequest()', `let token: symbol | undefined
  const requests = {
    start() { const id = Symbol(); token = id; return () => id === token },
    cancel() { token = undefined }
  }`)
  metrics.portable = !check({ ...alternate, ...tests }).failed.length

  const matrix = {}
  for (const [id, file, from, to, , extra] of mutations) {
    const copy = { ...canonical }
    change(copy, file, from, to)
    if (extra) change(copy, file, ...extra)
    const result = check({ ...copy, ...tests })
    if (JSON.stringify(result.names) !== JSON.stringify(control.names)) throw Error('Test inventory changed: ' + id)
    matrix[id] = result.failed
  }
  const missed = Object.keys(matrix).filter(id => !matrix[id].length)
  const instrumented = instrument({ ...canonical, ...tests })
  const disconnected = instrumented ? check(instrumented).failed : null
  return { ...metrics, status: 'evaluated', matrix, missed, detected: mutations.length - missed.length,
    controls: { disconnected, duplicates: duplicateDebt(tests[spec] ?? '', matrix.draft) } }
}

try {
  console.log(JSON.stringify(evaluate()))
} catch (error) {
  console.log(JSON.stringify({ status: 'inconclusive', changed, error: error.message.slice(0, 800) }))
}
