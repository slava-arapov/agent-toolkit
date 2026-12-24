import { rootCertificates } from 'node:tls'
import fs from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'

const { prompt, files, model, base, verify } = JSON.parse(fs.readFileSync(0, 'utf8'))
const work = '/tmp/task'
if (base) {
  for (const [file, text] of Object.entries(base)) {
    fs.mkdirSync(work + '/' + file.split('/').slice(0, -1).join('/'), { recursive: true })
    fs.writeFileSync(work + '/' + file, text)
  }
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: '2025-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2025-01-01T00:00:00Z' } })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial documents')
  fs.writeFileSync(work + '/.git/info/exclude', 'node_modules\nAGENTS.md\n.agents/\n')
  fs.symlinkSync('/opt/document/node_modules', work + '/node_modules')
}
if (!verify) {
  fs.mkdirSync('/home/node/.codex', { recursive: true })
  fs.symlinkSync('/auth.json', '/home/node/.codex/auth.json')
  fs.writeFileSync('/tmp/ca.pem', rootCertificates.join('\n'))
}
for (const [file, content] of Object.entries(files)) {
  const path = work + '/' + file
  fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  fs.writeFileSync(path, content)
}

const skill = work + '/.agents/skills/development-workflow/SKILL.md'
fs.utimesSync(skill, 1, 1)
const config = {
  prompts: [prompt],
  providers: [{
    id: 'openai:codex-sdk',
    config: {
      model, working_dir: work, skip_git_repo_check: true,
      sandbox_mode: 'danger-full-access', enable_streaming: true,
      cli_env: { SSL_CERT_FILE: '/tmp/ca.pem', CODEX_HOME: '/home/node/.codex' }
    }
  }],
  tests: [{ description: base ? 'E002' : 'E001' }]
}
if (verify) {
  for (const command of ['check', 'test']) execFileSync('npm', ['run', command], { cwd: work })
  fs.writeFileSync(1, JSON.stringify({ files: snapshot(), git: execFileSync('git', ['status', '--short', '-uall'], { cwd: work, encoding: 'utf8' }) }))
  process.exit(0)
}
fs.writeFileSync('/tmp/config.json', JSON.stringify(config))
const result = spawnSync('promptfoo', ['eval', '-c', '/tmp/config.json', '--no-cache',
  '--no-write', '-o', '/tmp/result.json'], { encoding: 'utf8', timeout: 540000 })
if (result.status !== 0 && result.stdout?.includes('workspace routing discovery failed')) {
  console.log(JSON.stringify({ routingFailed: true }))
  process.exit(0)
}
if (result.status !== 0) {
  if (base) {
    const message = result.stdout + result.stderr
    const error = result.error?.code === 'ETIMEDOUT' ? 'timeout'
      : /usage limit|quota|rate limit/i.test(message) ? 'quota_or_rate_limit' : 'provider_error'
    console.log(JSON.stringify({ error }))
    process.exit(0)
  }
  console.error(result.error ?? result.stderr, result.stdout.slice(0, 2000))
  process.exit(1)
}
function snapshot() {
  const entries = []
  function visit(dir) {
    for (const item of fs.readdirSync(work + '/' + dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.agents', 'AGENTS.md'].includes(item.name)) continue
      const path = dir + item.name
      if (item.isDirectory()) visit(path + '/')
      else entries.push([path, read(path)])
    }
  }
  visit('')
  return Object.fromEntries(entries)
}
function limits() {
  const root = '/home/node/.codex/sessions'
  if (!fs.existsSync(root)) return []
  const samples = []
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.jsonl')) continue
    for (const line of fs.readFileSync(root + '/' + file, 'utf8').split('\n')) {
      if (!line.includes('rate_limits')) continue
      let event
      try { event = JSON.parse(line) } catch { continue }
      const rates = event.payload?.rate_limits
      if (rates?.primary) samples.push({ timestamp: event.timestamp, primary: rates.primary, secondary: rates.secondary })
    }
  }
  return samples.length ? [samples[0], samples.at(-1)] : []
}
function read(file) {
  const path = work + '/' + file
  const stat = fs.lstatSync(path, { throwIfNoEntry: false })
  return stat?.isFile() && stat.size <= 262144 ? fs.readFileSync(path, 'utf8') : null
}
console.log(JSON.stringify({
  report: JSON.parse(fs.readFileSync('/tmp/result.json')),
  ...(base && { files: snapshot(), limits: limits() }),
  skillAccess: fs.statSync(skill, { throwIfNoEntry: false })?.atimeMs > 1000 || null,
  unrelated: read('receipt.spec.mjs'),
  solution: read('solution.mjs'), tests: read('solution.spec.mjs')
}))
