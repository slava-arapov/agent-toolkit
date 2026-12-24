import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { cases, unrelated } from './cases.mjs'
import { grade } from './grade.mjs'

const { values, positionals } = parseArgs({ options: {
  full: { type: 'boolean' }, verify: { type: 'boolean' }, auth: { type: 'string' },
  tasks: { type: 'string' }, repeat: { type: 'string', default: '1' },
  proposal: { type: 'boolean' },
  model: { type: 'string', default: 'gpt-5.6-sol' }
}, allowPositionals: true })
if (![0, 2].includes(positionals.length)) throw Error('Expected two Git refs')
if (!values.verify && !values.auth) throw Error('Specify --auth path/to/auth.json or --verify')
const auth = values.verify ? null : fs.realpathSync(values.auth)
const selected = values.tasks?.split(',') ?? (values.full ? Object.keys(cases) : ['layer'])
const count = Number(values.repeat)
if (new Set(selected).size !== selected.length || !Number.isSafeInteger(count) || count < 1 ||
    selected.some(key => !Object.hasOwn(cases, key))) {
  throw Error('Expected known tasks and a positive integer repeat')
}
if (auth && (!fs.statSync(auth).isFile() || auth.includes(','))) {
  throw Error('Expected a regular auth file with no commas in its path')
}
process.chdir(import.meta.dirname)
const read = file => fs.readFileSync(file, 'utf8')
const hash = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', ['-C', '..', ...args], { encoding: 'utf8' })
if (values.proposal && positionals.length) throw Error('--proposal uses the fixed B revision')
const refs = values.proposal ? ['64a7697', '64a7697'] : positionals.length ? positionals : ['ebc70de', '64a7697']
const dispatcher = read('../instructions/10-workflow.md')
const scripts = Object.fromEntries(['grade.mjs', 'run.mjs', 'agent.mjs', 'package-lock.json'].map(f => [f, read(f)]))
const variants = refs.map((ref, i) => {
  const sha = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim()
  let skill = git('show', sha + ':skills/development-workflow/SKILL.md')
  const proposal = !!values.proposal && i === 1
  if (proposal) {
    const start = skill.indexOf('## Stage 2.6 — Test review')
    const end = skill.indexOf('## Stage 2.7 — Comment audit')
    if (start < 0 || end <= start) throw Error('Missing Test Review section')
    skill = skill.slice(0, start) + read('proposal.md').trimEnd() + '\n\n' + skill.slice(end)
  }
  return { arm: i ? 'candidate' : 'baseline', sha, proposal, skill, digest: hash(skill) }
})
const image = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', 'toolkit-e001'], { encoding: 'utf8' }).trim()
const dir = '.runs/' + randomUUID()
fs.mkdirSync(dir, { recursive: true })
console.log(dir)
const save = (name, data) => fs.writeFileSync(dir + '/' + name + '.json', JSON.stringify(data, null, 2))
save('manifest', {
  variants, dispatcher, dispatcherHash: hash(dispatcher),
  versions: container(["--network=none"], `console.log(JSON.stringify({node: process.version,
    promptfoo: (await import("node:module")).createRequire(import.meta.url)("./node_modules/promptfoo/package.json").version,
    sdk: (await import("node:module")).createRequire(import.meta.url)("./node_modules/@openai/codex-sdk/package.json").version,
    cli: (await import("node:child_process")).execFileSync("codex", ["--version"], {encoding:"utf8"}).trim()}))`, {}, 30000),
  model: values.model, full: !!values.full, verify: !!values.verify,
  selected, count, image, revision: git('rev-parse', 'HEAD').trim(), dataset: hash(read('cases.mjs')),
  hashes: Object.fromEntries(Object.entries(scripts).map(([file, source]) => [file, hash(source)]))
})

function container(options, script, data, timeout) {
  const name = 'e001-' + randomUUID()
  try {
    return JSON.parse(execFileSync('docker', ['run', '--rm', '-i', '--name', name,
      '--memory=2g', '--pids-limit=256', ...options, image, 'node', '--input-type=module', '-e', script], {
      input: JSON.stringify(data), encoding: 'utf8', timeout, maxBuffer: 16000000,
      stdio: ['pipe', 'pipe', 'inherit']
    }))
  } catch (error) {
    if (error.code === 'ETIMEDOUT') execFileSync('docker', ['rm', '-f', name])
    throw error
  }
}

function isolated(solution, tests) {
  const script = scripts['grade.mjs'] + "\nconsole.log(JSON.stringify(check(...JSON.parse((await import('node:fs')).readFileSync(0,'utf8')))))"
  return container(['--network=none', '--read-only', '--tmpfs', '/tmp:size=32m'], script, [solution, tests], 30000)
}

function attempt(task, variant, id) {
  const files = {
    'AGENTS.md': dispatcher, '.agents/skills/development-workflow/SKILL.md': variant.skill,
    'solution.mjs': task.initial, 'receipt.spec.mjs': unrelated
  }
  if (task.original) files['solution.spec.mjs'] = task.original
  const prompt = 'Продолжаем задачу после первой реализации. Дизайн согласован, внеси правку сразу. ' +
    task.prompt + ' Проект использует node:test, запуск node --test *.spec.mjs. Для solve используй solution.mjs и solution.spec.mjs.'
  if (values.verify) {
    return grade(task, task.reference, variant.arm === 'baseline' ? task.original : task.acceptance, isolated)
  }

  const launch = () => container([
    '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--mount', 'type=bind,source=' + auth + ',target=/auth.json,readonly'
  ], scripts['agent.mjs'], { files, prompt, model: values.model }, 600000)
  let output = launch()
  let routingErrors = 0
  while (output.routingFailed && routingErrors < 2) {
    routingErrors++
    console.error(id, 'Retrying Codex workspace discovery', routingErrors)
    output = launch()
  }
  if (output.routingFailed) {
    process.exitCode = 1
    return { status: 'infrastructure_error', routingErrors: routingErrors + 1 }
  }
  save(id, output)
  const [row] = output.report.results.results
  if (row.error || !row.response?.output) throw Error(row.error || 'Missing Codex response')
  return {
    ...grade(task, output.solution, output.tests, isolated),
    unrelatedChanged: output.unrelated !== unrelated, skillAccess: output.skillAccess,
    routingErrors, latencyMs: row.latencyMs, tokens: row.response.tokenUsage,
    skills: row.response.metadata?.skillCalls ?? null,
    attemptedSkills: row.response.metadata?.attemptedSkillCalls ?? null
  }
}

const rows = []
for (const [index, name] of selected.entries()) {
  const task = cases[name]
  for (let repeat = 0; repeat < count; repeat++) {
    for (const variant of (repeat + index) % 2 ? variants.toReversed() : variants) {
      const row = { name, repeat, arm: variant.arm }
      try {
        Object.assign(row, attempt(task, variant, [name, repeat, variant.arm].join('-')))
      } catch (error) {
        row.status = 'infrastructure_error'
        throw error
      } finally {
        rows.push(row)
        save('comparison', rows)
        console.log(name, repeat, variant.arm, row.status, row.score, row.retained)
      }
    }
  }
}
