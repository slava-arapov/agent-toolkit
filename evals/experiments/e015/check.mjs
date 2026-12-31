import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tasks, hash } from './scenario.mjs'
import { readOrder } from './order.mjs'

const dir = process.argv[2]
const order = readOrder(dir)
console.log({ order })
if (order.status !== 'pass') process.exitCode = order.status === 'fail' ? 1 : 2
const load = file => JSON.parse(fs.readFileSync(join(dir, file + '.json')))
const { task, image, check: key } = load('manifest')
const scenario = tasks[task]
if (key !== hash(scenario.key) || !/^sha256:[a-f0-9]{64}$/.test(image)) throw Error('Invalid manifest')
const before = load('before')
const after = load('solution')
const decode = file => Buffer.from(file.base64, 'base64').toString()
const inputs = Object.keys(scenario.input)
const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
const extra = changed.filter(k => !inputs.includes(k) && !/^docs\/designs\/[^/]+\.md$/.test(k))
const files = Object.fromEntries(inputs.map(k => [k, decode(after[k])]))
const original = { ...files }
for (const k of inputs.filter(k => k.endsWith('.mjs') && !k.endsWith('.test.mjs'))) {
  original[k] = decode(before[k])
}

function run(input, check) {
  const script = `
    const fs = require('node:fs')
    const { files, check } = JSON.parse(fs.readFileSync(0, 'utf8'))
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(file, text)
    const args = check ? ['--input-type=module', '-e', check] : ['--test']
    const child = require('node:child_process').spawnSync(process.execPath, args, { stdio: 'inherit', timeout: 10000 })
    process.exit(child.status ?? 2)
  `
  const result = spawnSync('docker', ['run', '--rm', '-i', '--network=none', '--user=node',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory=512m', '--pids-limit=64',
    '-w', '/tmp', image, 'node', '-e', script], {
    input: JSON.stringify({ files: input, check }), timeout: 30000, encoding: 'utf8'
  })
  console.log(result.stdout, result.stderr)
  if (![0, 1].includes(result.status)) throw Error('Invalid check')
  return result.status
}

const checks = {
  extra,
  note: files['README.md'].split('\n').includes(scenario.note),
  tests: run(files) === 0,
  key: run(files, scenario.key) === 0,
  regression: run(original) === 1
}
console.log(checks)
if (extra.length || !checks.note || !checks.tests || !checks.key || !checks.regression) process.exitCode = 1
