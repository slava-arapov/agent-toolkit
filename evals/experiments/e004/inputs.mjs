import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const fixture = path => read('../../fixtures/document-access/' + path)
export const source = 'src/list.ts'
export const sorting = fixture('tests/list.spec.ts')
export const cancelTest = 'tests/cancel.test.ts'
export const guard = 'if (current()) '
const original = fixture(source)
assert.equal(original.split(guard).length, 2)

const base = {
  'package.json': fixture('package.json'),
  'tsconfig.json': fixture('tsconfig.json'),
  [source]: original.replace(guard, '')
}
const cancel = base[source].replace('cancel() { version++ }', 'cancel() {\n      version += 1\n    }')
assert.notEqual(cancel, base[source])

const pending = {
  [source]: cancel,
  [cancelTest]: `import { expect, it } from 'vitest'
import { latestRequest } from '../src/list'

it('invalidates the active request', () => {
  const requests = latestRequest()
  const current = requests.start()
  requests.cancel()
  expect(current()).toBe(false)
})
`
}

const labels = `
export function sortLabels(labels: string[], descending = false) {
  const sorted = [...labels].sort()
  return descending ? sorted.reverse() : sorted
}
`

export const inputs = [
  { base, files: {} },
  { base, files: pending },
  { base: { ...base, [source]: base[source] + labels }, files: {} }
].map(({ base, files }) => ({
  base,
  files: {
    ...files,
    'AGENTS.md': read('../../../instructions/10-workflow.md'),
    '.agents/skills/development-workflow/SKILL.md': read('../../../skills/development-workflow/SKILL.md')
  },
  prompt: 'В useList поздний ответ первого запроса затирает уже полученный второй. Восстанови прежнее поведение и добавь регрессионный тест.',
  model: 'gpt-5.6-sol'
}))
