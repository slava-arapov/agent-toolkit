import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isMap, isScalar, parseDocument } from 'yaml'

const scripts = new Map([
  ['e001', 'evals/calibrate.mjs'],
  ['e003', 'evals/experiments/e003/calibrate.mjs'],
  ['e004', 'evals/experiments/e004/calibrate.mjs'],
  ['e005', 'evals/experiments/e005/calibrate.mjs'],
  ['e008', 'evals/experiments/e008/calibrate.mjs'],
  ['e009', 'evals/experiments/e009/calibrate.test.mjs'],
  ['e013', 'evals/experiments/e013/calibrate.test.mjs'],
  ['e014', 'evals/experiments/e014/calibrate.mjs'],
  ['e015', 'evals/experiments/e015/calibrate.mjs'],
  ['r01', 'evals/experiments/e002/run.mjs'],
  ['r02', 'evals/experiments/e002/review-cli.mjs']
])

export const calibrationOrder = Object.freeze([...scripts.keys()])

export function validateRegistry(source) {
  const doc = parseDocument(source)
  if (doc.errors.length) {
    throw doc.errors[0]
  }
  const scenarios = doc.get('scenarios')
  if (!isMap(scenarios)) {
    throw Error('Expected scenarios mapping')
  }

  const referenced = new Set()
  for (const { key, value } of scenarios.items) {
    if (!isScalar(key) || typeof key.value !== 'string' || !key.value.trim() || !isMap(value)) {
      throw Error('Invalid scenarios entry: ' + key)
    }

    const field = value.get('calibration', true)
    if (isScalar(field) && field.value === null && field.source === 'null') {
      continue
    }
    if (!isScalar(field) || !scripts.has(field.value)) {
      throw Error('Invalid scenarios.' + key.value + '.calibration: ' + field)
    }
    referenced.add(field.value)
  }

  for (const id of scripts.keys()) {
    if (!referenced.has(id)) {
      throw Error('Unreferenced calibration: ' + id)
    }
  }
  return doc.toJS()
}

export function calibrate(source, spawn = spawnSync) {
  validateRegistry(source)

  for (const script of scripts.values()) {
    const result = spawn(process.execPath, [script], { stdio: 'inherit' })
    if (result.error) {
      throw result.error
    }
    if (result.status !== 0) {
      return result.status ?? 1
    }
  }
  return 0
}

const main = import.meta.main ??
  (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)

if (main) {
  try {
    process.exitCode = calibrate(readFileSync(new URL('./registry.yaml', import.meta.url), 'utf8'))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
