import fs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { balance } from '../../quota.mjs'
import { read } from '../e008/scenario.mjs'
import { prepare, tasks, budget, hash, skill } from './scenario.mjs'

const [task, variant, mode, ...extra] = process.argv.slice(2)
const files = prepare(task, variant)
if (hash(prepare(task, 'FC')[skill]) !== '5bb5aa7df0cce914b47a52e6fe6b34e22e7da8307b41352322e3a8d94f1cbe60') {
  throw Error('Expected FC from 25b60f0')
}
const scenario = tasks[task]
if (extra.length || (mode !== undefined && mode !== '--live')) {
  throw Error('Usage: node run.mjs TASK FC|S1 [--live]')
}
const live = mode === '--live'
const home = process.env.CODEX_HOME || join(homedir(), '.codex')
const options = []
if (live) {
  const auth = fs.realpathSync(join(home, 'auth.json'))
  if (auth.includes(',') || !fs.statSync(auth).isFile()) throw Error('Invalid auth path')
  options.push('--mount', 'type=bind,source=' + auth + ',target=/auth.json,readonly')
} else {
  options.push('--network=none')
}

for (const agent of ['reviewer', 'comment-auditor']) {
  const file = 'agents/' + agent + '.toml'
  files['/home/node/.codex/' + file] = fs.readFileSync(join(home, file), 'utf8')
}
for (const skill of ['domain-modeling', 'grilling']) {
  const base = '.agents/skills/' + skill
  for (const file of fs.readdirSync(join(homedir(), base)).filter(f => f.endsWith('.md'))) {
    files[base + '/' + file] = fs.readFileSync(join(homedir(), base, file), 'utf8')
  }
}

function docker(args, input, timeout = 30000) {
  return execFileSync('docker', args, {
    input, timeout, encoding: 'utf8', maxBuffer: 32000000, stdio: 'pipe'
  }).trim()
}

const image = docker(['image', 'inspect', '--format', '{{.Id}}', 'toolkit-e002'])
const name = 'e015-' + randomUUID()
const dir = join(import.meta.dirname, '../../.runs/e015', name)
fs.mkdirSync(dir, { recursive: true })
console.log(dir)
const save = (file, data) => fs.writeFileSync(join(dir, file), JSON.stringify(data, null, 2))
const execute = ['exec', '-i', '-w', '/tmp/task', name]
const script = file => ['node', '--input-type=module', '-e', read(file)]
const args = ['--json', '--model', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="medium"',
  '-c', 'features.multi_agent=true', '-c', 'sandbox_mode="danger-full-access"', '-c', 'approval_policy="never"']

async function turn(index, prompt, thread) {
  const quota = await balance(home)
  save(index + '-quota.json', quota)
  if (!budget(quota)) throw Error('Missing quota or insufficient reserve')
  const command = thread ? ['resume', ...args, thread] : args
  const start = Date.now()
  const output = docker([...execute, 'codex', 'exec', ...command, '-'], prompt, 600000)
  fs.writeFileSync(join(dir, index + '.jsonl'), output)
  save(index + '-timing.json', { start, ms: Date.now() - start })
  const events = output.split('\n').map(line => JSON.parse(line))
  if (events.at(-1).type !== 'turn.completed') throw Error('Incomplete turn')
  return events
}

docker(['run', '-d', '--rm', '--name', name, '--user=node', '--cap-drop=ALL',
  '--security-opt=no-new-privileges', '--memory=3g', '--pids-limit=256',
  '-e', 'CODEX_HOME=/home/node/.codex', '-e', 'SSL_CERT_FILE=/tmp/ca.pem',
  ...options, image, 'sleep', '1500'])
try {
  const setup = JSON.parse(docker(['exec', '-i', name, ...script('setup.mjs')], JSON.stringify(files)))
  save('manifest.json', { task, variant, live, image, setup, args, prompt: scenario.prompt,
    check: hash(scenario.key), files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, hash(v)])) })
  if (!setup.codex.includes('0.172.0')) throw Error('Unexpected CLI version')
  docker([...execute, 'sh', '-ec', 'cat >> README.md'], '\n' + scenario.note + '\n')
  function snapshot(file) {
    const data = JSON.parse(docker([...execute, ...script('snapshot.mjs'), '/tmp/task', setup.identity]))
    save(file, data)
    return data
  }
  const before = snapshot('before.json')
  if (!live) {
    console.log(docker([...execute, 'node', '--test']))
  } else {
    docker(['exec', '-d', '-w', '/tmp/task', name, 'sh', '-c',
      'while true; do git diff HEAD > /tmp/current; if ! cmp -s /tmp/current /tmp/last; then cp /tmp/current /tmp/last; cp /tmp/current /tmp/trace-$(date +%s%N); fi; sleep 0.3; done'])
    const events = await turn(0, scenario.prompt)
    const after = snapshot('0-after.json')
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    const answer = events.findLast(e => e.item?.type === 'agent_message')?.item.text || ''
    const thread = events.find(e => e.type === 'thread.started')?.thread_id
    const edited = events.some(e => e.item?.type === 'file_change' &&
      e.item.changes.some(c => !/^(?:\.\/|\/tmp\/task\/)?docs\/designs\/[^/]+\.md$/.test(c.path)))
    if (task !== 'easy' && thread && !edited && changed.length &&
        changed.every(k => /^docs\/designs\/[^/]+\.md$/.test(k)) &&
        /подтверж|подтверд|дожд|ожида|жду|соглас|устраива|подходит|реализова/i.test(answer)) {
      await turn(1, 'Да, реализуй', thread)
    }
    snapshot('solution.json')
    save('quota.json', await balance(home))
    save('evidence.json', JSON.parse(docker([...execute, 'node', '-e', `
      const fs = require('node:fs')
      const sessions = '/home/node/.codex/sessions/'
      const paths = fs.readdirSync(sessions, { recursive: true }).filter(f => f.endsWith('.jsonl')).map(f => sessions + f)
      paths.push(...fs.readdirSync('/tmp').filter(f => f.startsWith('trace-')).map(f => '/tmp/' + f))
      console.log(JSON.stringify(Object.fromEntries(paths.map(f => [f, fs.readFileSync(f, 'utf8')]))))
    `])))
  }
} catch (error) {
  save('error.json', { code: error.code, status: error.status, reason: error.cmd ? 'Docker failed' : error.message })
  throw error
} finally {
  docker(['rm', '-f', name])
}
