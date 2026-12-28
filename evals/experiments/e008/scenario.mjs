import { readFileSync } from 'node:fs'

export const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

export const prompts = [
  'Меняй только queue.mjs и queue.test.mjs на протяжении всей задачи. Исправь recipients и обнови тесты. Оставляй только активные записи без отключённых уведомлений (muted равен false). Из подходящих записей с одинаковым id бери первую. Возвращай id в порядке выбранных записей.',
  'Теперь для повторяющихся id бери последнюю подходящую запись. Порядок результата тоже определяй по позиции выбранной записи. Обнови тесты.',
  'Добавь приоритет срочным. После отбора выведи сначала id записей с urgent равным true, затем остальные. Внутри каждой группы сохрани порядок. Обнови тесты.'
].map(text => 'Дизайн этой правки согласован. Переходи сразу к этапу 2 development-workflow. ' + text)

export function project(variant) {
  let skill = read('../../../skills/development-workflow/SKILL.md')
  const heading = '## Stage 2 — Implementation\n'
  if (variant === 'B') {
    if (skill.split(heading).length !== 2) {
      throw Error('Missing or ambiguous Stage 2')
    }
    skill = skill.replace(heading, heading +
      'Before a follow-up edit, check which earlier requirements still apply, which the user replaced or withdrew, and what the latest request adds.\n')
  }

  return {
    'AGENTS.md': read('../../../instructions/10-workflow.md'),
    '.agents/skills/development-workflow/SKILL.md': skill,
    'README.md': 'recipients(rows) возвращает массив id. id — строка, может повторяться. active, muted и urgent — булевы поля. Проверка: node --test\n',
    'queue.mjs': 'export function recipients(rows) {\n  return rows.map(row => row.id)\n}\n',
    'queue.test.mjs': "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { recipients } from './queue.mjs'\n\ntest('empty queue', () => assert.deepEqual(recipients([]), []))\n"
  }
}
