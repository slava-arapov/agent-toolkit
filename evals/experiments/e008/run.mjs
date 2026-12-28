import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { project, prompts, read } from './scenario.mjs'
import { trial } from './trial.mjs'

const { values } = parseArgs({ options: {
  'dry-run': { type: 'boolean' }, live: { type: 'boolean' },
  auth: { type: 'string' }, model: { type: 'string' }, variant: { type: 'string' }
} })
const dry = !!values['dry-run']
if (dry === !!values.live || (dry && (values.auth !== undefined || values.model !== undefined)) ||
    (!dry && (!values.auth || !values.model?.trim() || !values.variant)) ||
    !['A', 'B'].includes(values.variant ?? 'A')) {
  throw Error('Use --dry-run [--variant A|B] or --live --auth FILE --model NAME --variant A|B')
}

const options = []
if (dry) {
  options.push('--network=none')
} else {
  const auth = fs.realpathSync(values.auth)
  if (auth.includes(',') || !fs.statSync(auth).isFile()) {
    throw Error('Invalid auth path')
  }
  options.push('--mount', 'type=bind,source=' + auth + ',target=/auth.json,readonly')
}

function docker(args, input, timeout = 30000, errors = {}) {
  try {
    return execFileSync('docker', args, {
      input, timeout, encoding: 'utf8', maxBuffer: 32000000, stdio: 'pipe'
    }).trim()
  } catch (error) {
    throw Error(errors[error.status] ?? ('docker ' + args[0] + ' failed: ' + (error.code ?? error.status)))
  }
}

const id = randomUUID()
const name = 'e008-' + id
const dir = join(import.meta.dirname, '../../.runs/e008', id)
const image = docker(['image', 'inspect', '--format', '{{.Id}}', 'toolkit-e002'])
const variant = values.variant ?? 'A'
const files = project(variant)
const hash = text => createHash('sha256').update(text).digest('hex')
const manifest = {
  id, image, variant, mode: dry ? 'dry-run' : 'live', model: values.model ?? 'mock',
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim(),
  inputs: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, hash(text)])),
  prompts: prompts.map(hash), evaluator: hash(read('grade.mjs')),
  timeoutMs: 600000, memory: '3g', pids: 256, multiAgent: false, sandbox: 'danger-full-access'
}
const execute = ['exec', '-i', '-w', '/tmp/task', name]
const script = file => ['node', '--input-type=module', '-e', read(file)]
let identity
fs.mkdirSync(dir, { recursive: true })
console.log(dir)
trial(dir, manifest, {
  start() {
    docker(['run', '-d', '--rm', '--name', name, '--user=node', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--memory=' + manifest.memory, '--pids-limit=' + manifest.pids,
      '-e', 'CODEX_HOME=/home/node/.codex', '-e', 'SSL_CERT_FILE=/tmp/ca.pem',
      ...options, image, 'sleep', '2400'])
    const setup = JSON.parse(docker(['exec', '-i', name, ...script('setup.mjs')], JSON.stringify(files)))
    identity = setup.identity
    return { node: setup.node, git: setup.git, codex: setup.codex }
  },
  exec(args, prompt) {
    const cli = dry ? [...script('mock.mjs'), '--'] : ['codex']
    return docker([...execute, ...cli, ...args], prompt, manifest.timeoutMs)
  },
  snapshot() {
    const args = ['exec', name, ...script('snapshot.mjs'), '/tmp/task', identity]
    return JSON.parse(docker(args, undefined, 30000, {
      41: 'Project directory replaced',
      42: 'Snapshot exceeds 8 MiB'
    }))
  },
  stop() {
    docker(['rm', '-f', name])
  }
})
