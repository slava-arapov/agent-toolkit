import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, stringify } from 'yaml'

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
  write('.gitignore', 'ignored/')
  for (const path of [dispatcher, skill, 'agents/reviewer.md', 'agents/comment-auditor.md']) write(path, 'old')
  commit()
  const base = git('rev-parse', 'HEAD')
  function run(status = 0, args = ['--base', base]) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
    assert.equal(result.status, status, result.stderr + result.stdout)
    if (status === 1) assert.equal(result.stdout, '')
    return result.stdout + result.stderr
  }
  return { write, git, run, commit, base }
}

test('база обязательна, игнорируемые файлы и пустой diff не дают задач', t => {
  const { run, write, base } = fixture(t)
  assert.match(run(1, []), /--base/)
  assert.match(run(1, ['--base', 'absent']), /--base/)
  write('ignored/secret')
  const output = run()
  assert.ok(output.includes(base))
  assert.match(output, /на конфигурацию: 0/)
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
  write('docs/evals/follow-up.md')
  const output = run()
  assert.match(output, /e005 ←.*reports\/e005.md.*list.ts/)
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
  assert.deepEqual([...output.matchAll(/^  (\w+) ←/gm)].map(m => m[1]), ['e001', 'e003', 'e004', 'e005', 'r01', 'r02'])
})

test('снятые связи требуют разбора, невалидные входы блокируют план', t => {
  const { run, write } = fixture(t)
  const next = parse(source)
  const entry = next.scenarios.E005
  entry.regressionInputs = ['d']
  write(registry, stringify(next))
  assert.match(run(2), /E005 → k/)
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
