import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { quotaReport } from './quota.mjs'
import { parse } from 'yaml'
import { calibrationOrder, validateRegistry } from './calibrate-all.mjs'

const registryPath = 'evals/registry.yaml'
const dispatcher = 'instructions/10-workflow.md'
const workflow = 'skills/development-workflow/SKILL.md'
const dependencies = new Map([
  [dispatcher, ['E002-R01-S1', 'E002-R02', 'E004']],
  [workflow, ['E003']]
])
const manual = {
  E003: 'Сверить действия и ответ с рубрикой',
  E004: 'Проверить границы правки и лишние абстракции',
  E005: 'Разметить замечания и чистый контроль',
  E006: 'Проверить вердикты и сохранение смысла сокращения',
  E007: 'Сверить итог с журналом последней версии'
}

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024
  })
}

function paths(...args) {
  return git(...args).split('\0').filter(Boolean)
}

function changes(base) {
  if (git('ls-files', '-u', '-z')) {
    throw Error('Сначала разрешите конфликты Git')
  }
  const changed = new Set(paths('diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', base, '--'))
  for (const file of paths('ls-files', '--others', '--exclude-standard', '-z')) {
    if (changed.has(file) && lstatSync(file).isFile() &&
        git('hash-object', '--', file).trim() === git('rev-parse', '--verify', base + ':' + file).trim()) {
      changed.delete(file)
      continue
    }
    changed.add(file)
  }
  return [...changed].sort()
}

function currentRegistry() {
  const registry = validateRegistry(readFileSync(registryPath, 'utf8'))
  for (const [id, entry] of Object.entries(registry.scenarios)) {
    const { role, regressionInputs: inputs } = entry
    const instruction = entry.instruction ?? registry.instruction
    if (typeof instruction !== 'string' || !instruction.trim() || !['research', 'regression'].includes(role)) {
      throw Error('Неверная инструкция или роль в ' + id)
    }
    if (role === 'regression' && (!Array.isArray(inputs) || !inputs.length ||
        inputs.some(x => typeof x !== 'string' || !x.trim() || x !== x.trim()) ||
        new Set(inputs).size !== inputs.length)) {
      throw Error('Неверные regressionInputs в ' + id)
    }
  }
  return registry
}

function removedLinks(base, current) {
  const missing = []
  let old
  try {
    old = parse(git('show', base + ':' + registryPath))
    if (!old?.scenarios || typeof old.scenarios !== 'object' || Array.isArray(old.scenarios)) {
      return ['Недоступна история реестра']
    }
  } catch {
    return ['Недоступна история реестра']
  }
  for (const [id, before] of Object.entries(old.scenarios)) {
    const after = current.scenarios[id]
    if (!after) {
      missing.push(id)
      continue
    }
    const previous = before.instruction ?? old.instruction
    if (previous && previous !== (after.instruction ?? current.instruction)) {
      missing.push(id + ' → ' + previous)
    }
    if (before.calibration && before.calibration !== after.calibration) {
      missing.push(id + ' → ' + before.calibration)
    }
    if (before.role === 'regression' && after.role !== before.role) {
      missing.push(id + ' → regression')
    }
    for (const input of before.regressionInputs ?? []) {
      if (after.role !== 'regression' || !after.regressionInputs.includes(input)) {
        missing.push(id + ' → ' + input)
      }
    }
  }
  return missing
}

function material(file) {
  if (/^evals\/experiments\/e009\/(project\/|check\.mjs$)/.test(file)) {
    return ['E009', 'E013']
  }
  if (file === 'docs/evals/follow-up.md') return ['E003', 'E004', 'E005', 'E006', 'E007']
  if (file === 'evals/fixtures/document-access/src/list.ts') return ['E002', 'E003', 'E004', 'E005']
  if (/^evals\/experiments\/e002\/(cache[-/])/.test(file)) return ['E002-R03']
  if (/^evals\/experiments\/e002\/booking[-/]/.test(file)) return ['E002-R02']
  if (/^evals\/experiments\/e002\/(patches|snapshots)\//.test(file)) return ['E002-R01-S1']
  if (/^evals\/(fixtures\/document-access\/|agent\.mjs$)/.test(file)) {
    return ['E002', 'E003', 'E004', ...(file === 'evals/agent.mjs' ? ['E001'] : [])]
  }
  if (/^evals\/(calibrate|cases|grade|run)\.mjs$/.test(file)) return ['E001']
  const match = /^(?:evals\/experiments\/|docs\/(?:designs|evals(?:\/reports)?)\/|evals\/)(e00[1-9]|e013|e014|e015)(?:\/|-|\.md$)/.exec(file)
  return match && [match[1].toUpperCase()]
}

async function plan(base, files, registry, reserve) {
  const local = new Map(), calibration = new Map(), models = new Map()
  const review = new Map(), gaps = new Map(), skipped = new Map()
  const scenarios = Object.entries(registry.scenarios)
  let attempts = 0

  function add(section, key, reason) {
    if (!section.has(key)) section.set(key, new Set())
    section.get(key).add(reason)
  }

  for (const file of files) {
    const reason = JSON.stringify(file)
    const targets = scenarios.filter(([id, entry]) => entry.role === 'regression' &&
      ((entry.instruction ?? registry.instruction) === file || dependencies.get(file)?.includes(id)))
    if (targets.length) {
      if (!existsSync(file)) add(gaps, 'Инструкция недоступна. Проверить перед запуском', reason)
      for (const [id, entry] of targets) {
        if (!models.has(id)) attempts += entry.regressionInputs.length
        add(models, id, reason)
        if (entry.calibration) add(calibration, entry.calibration, reason)
        if (Object.hasOwn(manual, id)) add(review, id + ' · ' + manual[id], reason)
      }
      continue
    }
    if (['package.json', 'package-lock.json'].includes(file)) {
      add(local, 'npm test', reason)
      add(review, 'Проверить изменения команд и зависимостей проекта', reason)
      for (const id of calibrationOrder) add(calibration, id, reason)
      continue
    }
    if (file === registryPath || file === 'evals/calibrate-all.mjs') {
      add(local, 'node --test test/eval-calibration.test.mjs', reason)
      for (const id of calibrationOrder) add(calibration, id, reason)
      if (file === registryPath) {
        for (const link of removedLinks(base, registry)) add(gaps, 'Проверить связь ' + link, reason)
      }
      continue
    }
    if (['evals/plan.mjs', 'evals/quota.mjs', 'evals/quota-history.yaml',
      'test/eval-plan.test.mjs', 'test/eval-calibration.test.mjs'].includes(file)) {
      add(local, 'node --test ' + (file.endsWith('calibration.test.mjs') ? file : 'test/eval-plan.test.mjs'), reason)
      continue
    }
    const groups = material(file)
    if (groups) {
      for (const group of groups) {
        const entries = scenarios.filter(([id]) => id === group || id.startsWith(group + '-'))
        if (!entries.length) add(gaps, 'Нет сценария ' + group, reason)
        for (const [id, entry] of entries) {
          if (entry.calibration) add(calibration, entry.calibration, reason)
          if (id === 'E002-R03') add(local, 'node evals/experiments/e002/review-cli.mjs --scenario R03', reason)
          if (id === 'E004' && !/\/(grade|calibrate)\.mjs$/.test(file)) {
            add(local, 'node evals/experiments/e004/verify.mjs', reason)
          }
        }
        add(review, group + ' · Проверить совместимость входов и ключ на хорошем и плохом примерах', reason)
      }
      continue
    }
    if (/^(docs\/.*|README|GLOSSARY|evals\/README)\.md$/.test(file)) {
      add(skipped, 'Документация без модельной проверки', reason)
    } else if (/^(skills|agents|instructions)\//.test(file)) {
      add(gaps, 'Нет регулярной проверки инструкции', reason)
    } else {
      add(gaps, 'Неизвестный путь. Рассмотреть все калибровки и весь регулярный набор', reason)
    }
  }

  function print(title, section, keys = section.keys()) {
    console.log('\n' + title)
    if (!section.size) console.log('  —')
    for (const key of keys) {
      if (!section.has(key)) continue
      const inputs = section === models ? ' [' + registry.scenarios[key].regressionInputs.join(', ') + ']' : ''
      console.log('  ' + key + inputs + ' ← ' + [...section.get(key)].join(', '))
    }
  }

  console.log('База: ' + base)
  print('Локальные проверки', local)
  print('Калибровки', calibration, calibrationOrder)
  print('Модельные входы', models)
  print('Ручная оценка', review)
  print('Пропуски', skipped)
  print('Пробелы покрытия', gaps)
  console.log('\nПопыток на конфигурацию: ' + attempts + '. A/B по три пары: ' + attempts * 6)
  console.log(await quotaReport(models, registry.scenarios, reserve))
  console.log(gaps.size ? 'Нужен разбор' : 'Выбор завершён')
  return gaps.size ? 2 : 0
}

try {
  const { values } = parseArgs({ options: {
    base: { type: 'string' },
    reserve: { type: 'string', default: '20' }
  } })
  if (!/^(?:[0-9]{1,2}|100)$/.test(values.reserve)) {
    throw Error('Укажите --reserve целым числом от 0 до 100')
  }
  let base
  try {
    if (values.base) base = git('rev-parse', '--verify', '--end-of-options', values.base + '^{commit}').trim()
  } catch {
    throw Error('Не удалось определить коммит. Укажите --base <rev>')
  }
  if (!base) throw Error('Укажите принятую ревизию через --base <rev>')
  process.exitCode = await plan(base, changes(base), currentRegistry(), Number(values.reserve))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
