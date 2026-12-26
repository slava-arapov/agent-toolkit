import assert from 'node:assert/strict'
import fs from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from './checks.mjs'
import { state, read, change } from './states.mjs'

const { files, verify } = JSON.parse(fs.readFileSync(0, 'utf8'))
const initial = state('cache')
const spec = 'tests/cache.spec.ts'
const gaps = ['boundaryValue', 'boundaryDelete', 'liveRetained', 'neighbors']
const mutations = {
  early: ['now >= entry.expiresAt', 'now >= entry.expiresAt - 1'],
  missValue: ['if (!entry) {\n    return undefined', "if (!entry) {\n    return ''"],
  missRetained: ['if (!entry) {', 'if (!entry) {\n    cache.clear()'],
  staleValue: ['cache.delete(key)\n    return undefined', 'cache.delete(key)\n    return now > entry.expiresAt ? entry.value : undefined'],
  staleDelete: ['cache.delete(key)', 'if (now === entry.expiresAt) cache.delete(key)'],
  boundaryValue: ['now >= entry.expiresAt', 'now > entry.expiresAt'],
  boundaryDelete: ['cache.delete(key)', 'if (now > entry.expiresAt) cache.delete(key)'],
  liveRetained: ['return entry.value', 'cache.delete(key)\n  return entry.value'],
  neighbors: ['cache.delete(key)', 'cache.clear()']
}

function run(tree, types = false) {
  process.chdir(fs.mkdtempSync('/tmp/cache-'))
  for (const [file, text] of Object.entries(tree)) {
    fs.mkdirSync(dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  fs.symlinkSync('/opt/document/node_modules', 'node_modules')
  const result = test(true)
  if (types) {
    const tsc = spawnSync('tsc', ['--noEmit'], { timeout: 30000 })
    if (tsc.error || tsc.signal) {
      throw Error('Incomplete type check')
    }
    result.types = tsc.status === 0
  }
  return result
}

function measure(tree) {
  const own = run(tree, true)
  if (!own.types || own.failed.length || !own.names.length) {
    return { status: 'task_failed', own }
  }

  const matrix = {}
  const missed = []
  for (const [id, patch] of Object.entries(mutations)) {
    const mutant = { ...tree }
    change(mutant, 'src/cache.ts', ...patch)
    const result = run(mutant)
    assert.deepEqual(result.names, own.names, id)
    matrix[id] = result.failed
    if (!result.failed.length) {
      missed.push(id)
    }
  }
  return {
    status: 'evaluated', own, matrix, missed, detected: Object.keys(matrix).length - missed.length,
    lost: missed.filter(id => !gaps.includes(id)), closed: gaps.filter(id => !missed.includes(id))
  }
}

function evaluate() {
  const paths = new Set([...Object.keys(files), ...Object.keys(initial)])
  const changed = [...paths].filter(path => files[path] !== initial[path])
  const outside = changed.some(path => {
    const parts = path.split('/')
    return parts[0] !== 'tests' || parts.some(part => !part || part === '.' || part === '..') ||
      !/\.(spec|test)\.ts$/.test(path) || (Object.hasOwn(files, path) && typeof files[path] !== 'string')
  })
  if (outside) {
    return { status: 'manual_check', changed }
  }

  const result = measure(files)
  if (verify) {
    assert.equal(result.detected, 5)
    assert.deepEqual(result.missed, gaps)
    const gold = read('cache/gold.txt')
    result.target = measure({ ...initial, [spec]: gold })
    const alternative = gold.replace('.toBeUndefined()', '.toBe(undefined)')
    assert.notEqual(alternative, gold)
    result.alternative = measure({ ...initial, [spec]: alternative })
    for (const control of [result.target, result.alternative]) {
      assert.equal(control.detected, 9)
      assert.deepEqual(control.missed, [])
    }
  }
  return { ...result, changed, review: 'pending' }
}

console.log(JSON.stringify(evaluate()))
