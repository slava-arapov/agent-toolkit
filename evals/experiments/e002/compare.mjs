import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { read, state } from './states.mjs'

const { values } = parseArgs({ options: {
  auth: { type: 'string' }, verify: { type: 'boolean' },
  model: { type: 'string', default: 'gpt-5.6-sol' },
  baseline: { type: 'string' }, candidate: { type: 'string' }, review: { type: 'boolean' },
  snapshot: { type: 'string' }, method: { type: 'string' }, booking: { type: 'boolean' },
  cache: { type: 'boolean' }, workflow: { type: 'string' }, single: { type: 'boolean' }
} })
if (values.workflow && !values.booking && !values.cache) {
  throw Error('--workflow requires --booking or --cache')
}
const { snapshot, method } = values
if (values.single && (values.booking || method || values.baseline)) throw Error('--single runs only the candidate on S1 or S2')
if (values.cache) {
  if (method !== 'F2' || values.booking || snapshot !== undefined || values.review ||
      values.baseline || values.candidate || (values.auth && !values.workflow)) {
    throw Error('Use --cache --method F2 with --verify or --auth FILE --workflow REV')
  }
} else if (values.booking) {
  if (!['F2', 'E'].includes(method) || snapshot !== undefined || values.review || values.baseline || values.candidate)
    throw Error('Use --booking --method F2|E')
} else if (snapshot !== undefined || method !== undefined) {
  if (!['1', '2'].includes(snapshot) || !['F', 'F+', 'E'].includes(method)
      || values.baseline || values.candidate || values.review) throw Error('Use --snapshot 1|2 --method F|F+|E')
}
if (!!values.verify === !!values.auth) throw Error('Specify --verify or --auth FILE')
const auth = values.auth && fs.realpathSync(values.auth)
if (auth && (auth.includes(',') || !fs.statSync(auth).isFile())) throw Error('Invalid auth path')
process.chdir(import.meta.dirname)
const hash = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const skillPath = 'skills/development-workflow/SKILL.md'
const skillFile = '.agents/' + skillPath
const arms = method === 'E' ? ['reviewer', 'E'] : method ? [method] : values.single ? ['candidate'] : ['baseline', 'candidate']
const variants = arms.map(arm => {
  const ref = values.workflow ?? values[arm]
  const sha = ref && git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')
  const skill = sha ? git('show', sha + ':' + skillPath) + '\n' : read('../../../' + skillPath)
  return { arm, sha: sha || 'working-tree', skill, digest: hash(skill) }
})
const image = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', 'toolkit-e002'], { encoding: 'utf8' }).trim()
const dir = '../../.runs/e002-' + randomUUID()
fs.mkdirSync(dir, { recursive: true })
console.log(dir)
const save = (name, data) => fs.writeFileSync(dir + '/' + name + '.json', JSON.stringify(data, null, 2))
const agent = read('../../agent.mjs')
const base = state(values.cache ? 'cache' : values.booking ? 'booking-base' : 0)
const n = values.cache ? 'cache' : values.booking ? 'booking' : snapshot ? 'R' + snapshot : values.review ? 2 : 1
const initial = state(n)
const dispatcher = read('../../../instructions/10-workflow.md')
const prompt = read(values.cache ? 'cache/prompt.md' : values.booking ? 'booking/prompt.md' : values.review || snapshot ? 'feedback.md' : 'scenario.md')
const replay = snapshot && JSON.parse(read('snapshots/' + snapshot + '.json'))
const scenario = read('scenario.md')
if (replay) {
  const digest = hash(JSON.stringify({ base, files: initial, scenario, summary: replay.summary }))
  assert.equal(digest, replay.digest, 'The saved S1 input has changed')
}
const history = replay ? scenario + '\nИтог предыдущей итерации:\n' +
  replay.summary + '\n\nТекущее поручение:\n' : ''
const criterion = 'Перед удалением каждого сценария обоснуй, почему он не защищает от самостоятельной правдоподобной регрессии. Совпадения текущей ветки или результата недостаточно. Если самостоятельная гарантия есть, сохрани её.'
let findings
function request(arm) {
  if (values.booking) {
    if (arm === 'reviewer') return prompt + '\nТы независимый ревьюер. Только предложи изменения, файлы не меняй.'
    return prompt + '\nМеняй только тесты. Запусти npm test и npm run check.' +
      (arm === 'E' ? '\nОцени замечания независимого ревьюера, примени принятые и укажи отклонённые.\n' + findings : '')
  }
  if (!snapshot) return prompt
  if (arm === 'reviewer') return 'Ты независимый ревьюер тестов. Реализация согласована. Проверь тесты за всю задачу, включая предыдущие итерации. Только предложи обоснованные изменения, файлы не меняй. ' + criterion
  if (arm === 'E') return history + prompt + criterion + '\nОцени замечания независимого ревьюера, примени принятые и укажи отклонённые.\n' + findings
  return history + prompt + (arm === 'F+' ? criterion : '')
}
function fullSkill(raw, skill) {
  try {
    const trace = typeof raw === 'string' ? JSON.parse(raw) : raw
    return trace?.items?.some(item => item.aggregated_output?.includes(skill.trim())) ?? null
  } catch { return null }
}
const versions = JSON.parse(execFileSync('docker', ['run', '--rm', '--network=none', image, 'node', '-e', `
  const fs = require('fs')
  const version = path => require(path + '/package.json').version
  console.log(JSON.stringify({ node: process.version, promptfoo: version('./node_modules/promptfoo'),
    sdk: version('./node_modules/@openai/codex-sdk'), vitest: version('/opt/document/node_modules/vitest'),
    cli: require('child_process').execFileSync('codex', ['--version'], {encoding:'utf8'}).trim(),
    lock: require('crypto').createHash('sha256').update(fs.readFileSync('/opt/document/package-lock.json','utf8').replaceAll('\\r\\n','\\n')).digest('hex') }))
`], { encoding: 'utf8' }))
assert.equal(versions.lock, hash(initial['package-lock.json']), 'Rebuild images')
save('manifest', { image, versions, variants, revision: git('rev-parse', 'HEAD'), model: values.model,
  verify: !!values.verify, prompt, dispatcher, state: method ? n : 'S' + n, input: hash(JSON.stringify({ base, initial })),
  replay: replay?.digest, agent: hash(agent), runner: hash(read('compare.mjs')) })
const rows = []
for (const { arm, skill } of variants) {
  const name = 'r01-' + randomUUID()
  const row = { arm, started: new Date().toISOString(), status: 'infrastructure_error' }
  if (method) {
    row.request = request(arm)
    row.requestHash = hash(row.request)
  }
  const start = Date.now()
  try {
    const files = { ...initial, 'AGENTS.md': dispatcher, [skillFile]: skill }
    const options = auth ? ['--mount', 'type=bind,source=' + auth + ',target=/auth.json,readonly'] : ['--network=none']
    const output = JSON.parse(execFileSync('docker', ['run', '--rm', '-i', '--name', name,
      '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory=3g', '--pids-limit=256',
      ...options, image, 'node', '--input-type=module', '-e', agent], {
      input: JSON.stringify({ files, base, prompt: row.request ?? prompt, model: values.model, verify: values.verify }),
      encoding: 'utf8', timeout: 600000, maxBuffer: 32000000
    }))
    save(arm, output)
    if (values.verify) {
      assert.deepEqual(output.files, initial)
      if (values.cache) {
        assert.equal(output.git, '')
      } else {
        assert.match(output.git, values.booking ? /M tests\/booking.spec.ts/ : /\?\? tests\/access.spec.ts/)
      }
      row.status = 'verified'
      if (arm === 'reviewer') {
        findings = 'Контрольный запуск'
        row.status = 'review_verified'
        continue
      }
      break
    }
    const trial = output.report?.results?.results?.[0]
    if (output.routingFailed || !trial?.response?.output || trial.error) {
      row.reason = output.routingFailed ? 'routing' : output.error || 'provider_error'
      if (row.reason === 'timeout') row.status = 'timeout'
      process.exitCode = 1
      break
    }
    const response = trial.response
    Object.assign(row, { status: 'awaiting_evaluation', latencyMs: trial.latencyMs,
      tokens: response.tokenUsage, limits: output.limits, skillAccess: output.skillAccess,
      fullSkill: fullSkill(response.raw, skill) })
    if (arm === 'reviewer') {
      findings = response.output
      row.status = 'reviewed'
      if (JSON.stringify(Object.entries(output.files).sort()) !== JSON.stringify(Object.entries(initial).sort())) {
        row.status = 'reviewer_modified_files'
        process.exitCode = 1
        break
      }
    }
  } catch (error) {
    if (error.code === 'ETIMEDOUT') {
      row.status = 'timeout'
      execFileSync('docker', ['rm', '-f', name])
    }
    throw error
  } finally {
    row.elapsedMs = Date.now() - start
    rows.push(row)
    save('comparison', rows)
    console.log(arm, row.status, row.reason, row.tokens?.total, row.elapsedMs)
  }
}
