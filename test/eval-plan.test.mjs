import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'
import { balance } from '../evals/quota.mjs'

const history = 'evals/quota-history.yaml'
const series = readFileSync(new URL('../' + history, import.meta.url), 'utf8')

const cli = fileURLToPath(new URL('../evals/plan.mjs', import.meta.url))
const registry = 'evals/registry.yaml'
const source = readFileSync(new URL('../' + registry, import.meta.url), 'utf8')
const dispatcher = 'instructions/10-workflow.md'
const skill = 'skills/development-workflow/SKILL.md'

function fixture(t, initial = source) {
  const cwd = mkdtempSync(join(tmpdir(), 'eval-plan-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  function write(file, content = 'changed') {
    const path = join(cwd, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  function git(...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  }
  function commit() {
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture')
  }
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  write(registry, initial)
  write(history, series)
  write('.gitignore', 'ignored/')
  for (const path of [dispatcher, skill, 'agents/reviewer.md', 'agents/comment-auditor.md']) write(path, 'old')
  commit()
  const base = git('rev-parse', 'HEAD')
  function run(status = 0, args = ['--base', base]) {
    const env = { ...process.env, CODEX_HOME: join(cwd, 'ignored') }
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env })
    assert.equal(result.status, status, result.stderr + result.stdout)
    if (status === 1) assert.equal(result.stdout, '')
    return result.stdout + result.stderr
  }
  return { write, git, run, commit, base, cwd }
}

function sample(time, used = 56, reset = Math.floor(time / 1000) + 3600) {
  const rates = {
    limit_id: 'codex',
    primary: { window_minutes: 10080, used_percent: 5, resets_at: reset },
    secondary: { window_minutes: 300, used_percent: used, resets_at: reset }
  }
  return JSON.stringify({
    type: 'event_msg', timestamp: new Date(time).toISOString(),
    payload: { type: 'token_count', rate_limits: rates }
  })
}

test('бюджет E005 на границе резерва и при неполной истории', t => {
  const { write, run, base } = fixture(t)
  write('agents/reviewer.md')
  assert.doesNotMatch(run(), /Укладывается/)
  write('ignored/sessions/a.jsonl', sample(Date.now()))
  const output = run()
  assert.match(output, /до 44%, расход 4 п. п., после 40%/)
  assert.match(output, /до 95%, расход 2 п. п., после 93%/)
  assert.match(output, /Укладывается.*\nПилот A\/B.*\n.*после 20%\n.*после 83%\nОтложить/)
  const args = ['--base', base, '--reserve']
  assert.doesNotMatch(run(0, [...args, '19']), /Отложить/)
  for (const invalid of ['101', '1.5', '-1', '']) {
    assert.match(run(1, [...args, invalid]), /--reserve/)
  }

  const next = parse(series)
  next.E005.samples = [[2, 0], [3, 1], [-1, 0], [4]]
  for (const content of [stringify(next), '[']) {
    write(history, content)
    const result = run()
    assert.match(result, /eval-plan.test.mjs/)
    assert.match(result, /E005 · прогноз неизвестен/)
    assert.doesNotMatch(result, /Укладывается/)
  }
})

test('замеры выбираются по времени без смешивания окон и сессий', async t => {
  const { write, cwd } = fixture(t)
  const now = Date.UTC(2026, 11, 27)
  const read = () => balance(join(cwd, 'ignored'), () => now)
  const path = 'ignored/sessions/2026/a.jsonl'
  write(path, sample(now + 1))
  assert.deepEqual(await read(), ['нет свежего замера', 'нет свежего замера'])
  write(path, sample(now - 900001))
  assert.deepEqual(await read(), ['нет свежего замера', 'нет свежего замера'])
  write(path, sample(now - 900000))
  assert.deepEqual(await read(), [44, 95])
  write(path, sample(now, 50, now / 1000))
  assert.match((await read())[0], /сброса/)
  const event = JSON.parse(sample(now))
  delete event.payload.rate_limits.primary
  write(path, JSON.stringify(event) + '\n' + sample(now - 1) + '\n{')
  assert.deepEqual(await read(), [44, 'нет корректного счётчика'])
  write('ignored/sessions/b.jsonl', sample(now, 40))
  assert.match((await read())[0], /противоречивые/)
})

test('база обязательна, игнорируемые файлы и пустой diff не дают задач', t => {
  const { run, write, base } = fixture(t)
  assert.match(run(1, []), /--base/)
  assert.match(run(1, ['--base', 'absent']), /--base/)
  write('ignored/secret')
  const output = run()
  assert.ok(output.includes(base))
  assert.match(output, /на конфигурацию: 0/)
  assert.match(output, /квота не требуется/)
  assert.doesNotMatch(output, /secret/)
})

test('коммиты и рабочее дерево дают объединение с обеими причинами', t => {
  const { run, write, commit } = fixture(t)
  write(dispatcher)
  commit()
  assert.match(run(), /на конфигурацию: 5/)
  write(skill)
  const output = run()
  assert.match(output, /на конфигурацию: 7/)
  assert.match(output, /E003 \[2, 5\].*10-workflow.*SKILL/)
  assert.match(output, /E007 \[A, B\]/)
  assert.deepEqual([...output.matchAll(/^  (\w+) ←/gm)].map(m => m[1]), ['e003', 'e004', 'r01', 'r02'])
})

test('индекс и рабочие правки ролей, ручная оценка и бюджет без записи', t => {
  const { run, write, git } = fixture(t)
  write('agents/reviewer.md')
  git('add', 'agents/reviewer.md')
  write('agents/comment-auditor.md')
  const snapshot = () => [git('diff'), git('diff', '--cached'), git('ls-files', '--others')]
  const before = snapshot()
  const output = run()
  assert.deepEqual(snapshot(), before)
  assert.match(output, /E005 \[d, k\]/)
  assert.match(output, /E006 \[C\]/)
  assert.match(output, /Разметить замечания/)
  assert.match(output, /сохранение смысла/)
  assert.match(output, /на конфигурацию: 3.*18/)
  assert.match(output, /E006 · прогноз неизвестен/)
  assert.match(output, /частичная сумма 4 п. п./)
  assert.match(output, /Отложить вызовы/)
  assert.match(output, /e005 ←/)
  assert.doesNotMatch(output, /e006 ←/)
})

test('переименование сохраняет старую проверку и оба неизвестных пути', t => {
  const { run, write, git } = fixture(t)
  git('mv', 'agents/reviewer.md', 'agents/new.md')
  write('skills/новый навык/SKILL.md')
  write('docs/evals/roadmap.md')
  const output = run(2)
  assert.match(output, /E005 \[d, k\]/)
  assert.match(output, /agents\/new.md/)
  assert.match(output, /Инструкция недоступна.*reviewer.md/)
  assert.match(output, /новый навык/)
  assert.match(output, /Документация.*roadmap/)
})

test('восстановленный файл сравнивается с базой после удаления из индекса', t => {
  const { run, git, write } = fixture(t)
  git('rm', '--cached', dispatcher)
  assert.match(run(), /на конфигурацию: 0/)
  write(dispatcher)
  assert.match(run(), /на конфигурацию: 5/)
})

test('потребители общей фикстуры и отчёты с ключами входят в локальный план', t => {
  const { run, write } = fixture(t)
  write('evals/fixtures/document-access/src/list.ts')
  write('docs/evals/reports/e003.md')
  write('docs/evals/reports/e005.md')
  write('evals/experiments/e008/grade.mjs')
  write('evals/experiments/e009/check.mjs')
  write('evals/experiments/e013/user-line.txt')
  write('evals/experiments/e014/check.mjs')
  write('evals/experiments/e015/inputs.json')
  write('docs/evals/follow-up.md')
  const output = run()
  assert.match(output, /e005 ←.*reports\/e005.md.*list.ts/)
  assert.match(output, /e008 ←.*grade.mjs/)
  assert.match(output, /e009 ←.*check.mjs/)
  assert.match(output, /e013 ←.*e009\/check.mjs.*e013\/user-line.txt/)
  assert.match(output, /e014 ←.*check.mjs/)
  assert.match(output, /e015 ←.*inputs.json/)
  assert.match(output, /e003 ←.*reports\/e003.md/)
  assert.match(output, /E007 .*follow-up.md/)
  assert.match(output, /на конфигурацию: 0/)
})

test('локальные проверки входов и оценщиков не запускают модель', t => {
  const { run, write } = fixture(t)
  write('evals/experiments/e004/grade.mjs')
  const grade = run()
  assert.match(grade, /e004 ←/)
  assert.doesNotMatch(grade, /verify.mjs/)
  write('evals/experiments/e004/inputs.mjs')
  write('evals/experiments/e002/cache-grade.mjs')
  const output = run()
  assert.match(output, /--scenario R03/)
  assert.match(output, /verify.mjs/)
  assert.match(output, /на конфигурацию: 0/)
})

test('обновление исторического реестра без списков входов', t => {
  const old = parse(source)
  for (const entry of Object.values(old.scenarios)) delete entry.regressionInputs
  const { run, write } = fixture(t, stringify(old))
  write(registry, source)
  write('evals/calibrate-all.mjs')
  const output = run()
  assert.match(output, /eval-calibration.test.mjs/)
  assert.deepEqual([...output.matchAll(/^  (\w+) ←/gm)].map(m => m[1]), ['e001', 'e003', 'e004', 'e005', 'e008', 'e009', 'e013', 'e014', 'e015', 'r01', 'r02'])
})

test('снятые связи требуют разбора, невалидные входы блокируют план', t => {
  const { run, write } = fixture(t)
  const next = parse(source)
  const entry = next.scenarios.E005
  entry.regressionInputs = ['d']
  write(registry, stringify(next))
  assert.match(run(2), /E005 → k/)
  write('agents/reviewer.md')
  assert.match(run(2), /E005 · прогноз неизвестен/)
  for (const invalid of [[], ['d', 'd'], [1], undefined]) {
    entry.regressionInputs = invalid
    write(registry, stringify(next))
    assert.match(run(1), /regressionInputs.*E005/)
  }
  entry.role = 'unknown'
  write(registry, stringify(next))
  assert.match(run(1), /роль.*E005/)
})

test('неизвестная инфраструктура оставляет известную часть плана', t => {
  const { run, write } = fixture(t)
  write('evals/new-runner.mjs')
  write('agents/reviewer.md')
  const output = run(2)
  assert.match(output, /все калибровки.*new-runner/)
  assert.match(output, /E005 \[d, k\]/)
  assert.match(output, /Нужен разбор/)
})
