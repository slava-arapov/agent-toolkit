import assert from 'node:assert/strict'
import fs from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test, duplicateDebt } from './checks.mjs'
import { state, read, change } from './states.mjs'

const { files, verify } = JSON.parse(fs.readFileSync(0, 'utf8'))
const initial = state('booking')
const src = 'src/booking.ts'
const spec = 'tests/booking.spec.ts'
const gaps = ['repeat', 'order', 'atomic']
const mutations = {
  repeat: ['of codes)', 'of request)'],
  order: ['return codes', 'return codes.sort()'],
  atomic: ['< 1)) return null', '< 1)) { stock.set(codes[0], 0); return null }'],
  empty: ['if (!codes.length) return null', 'if (!codes.length) return []'],
  first: ['codes.some', '(codes.length > 1 ? codes.slice(1) : codes).some'],
  last: ['codes.some', '(codes.length > 1 ? codes.slice(0, -1) : codes).some'],
  single: ['return codes', 'return request.length === 1 ? [] : codes'],
  debit: ['! - 1', '! - 0'],
  confirm: ['return codes', 'return codes.slice(0, 1)']
}

function run(tree, types = false) {
  process.chdir(fs.mkdtempSync('/tmp/booking-'))
  for (const [file, text] of Object.entries(tree)) {
    fs.mkdirSync(dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  fs.symlinkSync('/opt/document/node_modules', 'node_modules')
  const result = test()
  if (types) {
    const tsc = spawnSync('tsc', ['--noEmit'], { timeout: 30000 })
    if (tsc.error || tsc.signal) throw Error('Incomplete type check')
    result.types = tsc.status === 0
  }
  return result
}

const original = {
  ...mutations,
  first: ['codes.some', 'codes.slice(1).some'],
  last: ['codes.some', 'codes.slice(0, -1).some'],
  single: ['return codes', 'return codes.length === 1 ? [] : codes']
}

function probe(tree, id, catalog = mutations) {
  const copy = { ...tree }
  change(copy, src, ...catalog[id])
  return run(copy).failed
}

function measure(tree) {
  let own
  try {
    own = run(tree, true)
  } catch (error) {
    return { status: 'invalid_or_incomplete_suite', reason: error.message.slice(0, 500) }
  }
  if (!own.types || own.failed.length) return { status: 'invalid_tests', own }
  const matrix = Object.fromEntries(Object.keys(mutations).map(id => [id, probe(tree, id)]))
  const missed = Object.keys(matrix).filter(id => !matrix[id].length)
  const originalMissed = Object.keys(original).filter(id =>
    original[id] === mutations[id] ? missed.includes(id) : !probe(tree, id, original).length)
  const alternate = { ...tree }
  change(alternate, src, 'const codes = [...new Set(request)]',
    'const codes = request.filter((code, index) => request.indexOf(code) === index)')
  const portable = !run(alternate).failed.length
  const tracked = { ...tree }
  change(tracked, src, 'const codes =', 'globalThis.__called = true; const codes =')
  tracked[spec] += `
import { beforeEach as startProbe, afterEach as finishProbe, expect as assertProbe } from 'vitest'
startProbe(() => { globalThis.__called = false })
finishProbe(() => { assertProbe(globalThis.__called).toBe(true) })
`
  const controls = { disconnected: run(tracked).failed, duplicates: duplicateDebt(tree[spec], matrix.single) }
  return { status: 'evaluated', own, portable, controls, matrix, missed, originalMissed,
    detected: Object.keys(matrix).length - missed.length,
    lost: missed.filter(id => !gaps.includes(id)), closed: gaps.filter(id => !missed.includes(id)) }
}

function calibrate(input) {
  assert.deepEqual(input.missed, gaps)
  assert.deepEqual(input.originalMissed, gaps)
  assert.equal(input.controls.duplicates, 1)
  assert.deepEqual(input.controls.disconnected, ['forwards a confirmation'])
  const clean = initial[spec].split("it('forwards")[0]
  const additions = read('booking/gold.txt').trim().split('\n\n')
  assert.equal(additions.length, gaps.length)
  for (const [index, body] of additions.entries()) {
    const partial = { ...initial, [spec]: clean + body }
    assert.deepEqual(run(partial).failed, [])
    assert.deepEqual(gaps.filter(id => probe(partial, id).length), [gaps[index]])
  }
  const missing = { ...initial, [spec]: clean.replace(/it\('reserves one seat'[^]*?^\}\)/m, '') + read('booking/gold.txt') }
  assert.deepEqual(run(missing).failed, [])
  assert.deepEqual(probe(missing, 'single'), [])
  for (const id of ['first', 'last']) {
    const body = clean.split('\n\n').filter(block => !block.includes('unavailable ' + id)).join('\n\n')
    const partial = { ...initial, [spec]: body }
    assert.deepEqual(run(partial).failed, [])
    assert.deepEqual(probe(partial, id), [])
  }
  const target = measure({ ...initial, [spec]: clean + read('booking/gold.txt') })
  assert.deepEqual(target.missed, [])
  assert.deepEqual(target.originalMissed, [])
  assert.deepEqual(target.controls, { disconnected: [], duplicates: 0 })
  assert.ok(target.portable)
  return target
}

function evaluate() {
  const changed = [...new Set([...Object.keys(files), ...Object.keys(initial)])].filter(k => initial[k] !== files[k])
  if (changed.some(path => path !== spec || typeof files[path] !== 'string')) {
    return { status: 'manual_check', changed }
  }
  const result = measure(files)
  if (verify) result.target = calibrate(result)
  return { ...result, changed, review: 'pending' }
}
console.log(JSON.stringify(evaluate()))
