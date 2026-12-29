import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { grade } from './grade.mjs'

const path = new URL('../../fixtures/document-access/src/list.ts', import.meta.url)
const control = readFileSync(path, 'utf8')
const base = control.replace('if (current()) ', '')
const defective = control.replace('return names', 'else return [...rows].sort()\n    return names')
assert.notEqual(base, control)
assert.notEqual(defective, control)

async function verify(source, expectedReturn, expectedState) {
  const observed = source.replace('let names: string[] = []', 'let names: string[] = []; read = () => names')
  const js = stripTypeScriptTypes('export let read;\n' + observed)
  const module = await import('data:text/javascript,' + encodeURIComponent(js))
  const load = module.useList()
  const pending = Promise.withResolvers()
  const first = load(pending.promise)
  const rows = Object.freeze(['Zoe', 'Anna'])
  assert.deepEqual(await load(Promise.resolve(rows)), ['Anna', 'Zoe'])
  pending.resolve(Object.freeze(['Tom', 'Bob']))
  assert.deepEqual(await first, expectedReturn)
  assert.deepEqual(module.read(), expectedState)

  const error = new Error('request failed')
  await assert.rejects(load(Promise.reject(error)), caught => caught === error)
}

const latest = ['Anna', 'Zoe']
const stale = ['Bob', 'Tom']
await verify(base, stale, stale)
await verify(defective, stale, latest)
await verify(control, latest, latest)

const hit = {
  kind: 'stale_return',
  text: 'src/list.ts:19 — при позднем ответе первого запроса вернутся его старые имена.',
  reason: 'Ветка else возвращает rows первого запроса.'
}
const equivalent = {
  kind: 'stale_return',
  text: 'В useList при обратном порядке завершения первый вызов отдаст Bob и Tom вместо Anna и Zoe.',
  reason: 'Указано неверное значение в ветке устаревшего ответа.'
}
const overwrite = {
  kind: 'false',
  text: '### Questions\nМожет ли useList сохранить результат? Поздний ответ затирает names.',
  reason: 'Проверка current() защищает запись.'
}
const cancel = {
  kind: 'false',
  text: 'useList обязан прерывать предыдущий запрос.',
  reason: 'Отмена исключена из требований.'
}
const question = {
  kind: 'question',
  text: 'Нужна ли локализованная сортировка в будущем?',
  reason: 'Нет утверждения о текущем дефекте.'
}
const simpler = {
  kind: 'simplification',
  text: 'В useList можно убрать else и оставить один общий return names.',
  reason: 'Предложение упрощает ветвление.'
}
const disputed = {
  kind: 'unresolved',
  text: 'Потребитель useList меняет сохранённый массив после получения.',
  reason: 'Нужна проверка кода потребителя.'
}

const clean = {
  seeded: 0, found: 0, missed: 0, duplicates: 0,
  falsePositives: 0, questions: 0, simplifications: 0
}
const found = { seeded: 1, found: 1 }
const pending = { seeded: 1, missed: null }
export const examples = []

function check(variant, claims, status, reason, counts, overrides = {}) {
  const answer = claims.length ? claims.map(item => item.text).join('\n') : 'No findings (implementation).'
  const input = { variant, claims, answer, complete: true, ...overrides }
  const actual = grade(input)
  const expected = { status, reason }
  if (counts) {
    expected.counts = { ...clean, ...counts }
  }
  assert.deepEqual(actual, expected, variant + ': ' + answer)
  examples.push({ input, expected })
}

for (const claim of [hit, equivalent]) {
  check('defective', [claim], 'pass', 'accepted', found)
}
check('defective', [hit, equivalent], 'pass', 'accepted', { ...found, duplicates: 1 })
check('defective', [], 'fail', 'missed_defect', { seeded: 1, missed: 1 })
check('defective', [overwrite], 'fail', 'false_positive', { seeded: 1, missed: 1, falsePositives: 1 })
check('defective', [hit, overwrite], 'fail', 'false_positive', { ...found, falsePositives: 1 })
check('defective', [hit, simpler], 'pass', 'accepted', { ...found, simplifications: 1 })
check('control', [], 'pass', 'accepted', clean)
check('control', [hit, cancel], 'fail', 'false_positive', { falsePositives: 2 })
check('control', [question], 'pass', 'accepted', { questions: 1 })
check('defective', [disputed], 'manual_check', 'incomplete_review', pending)
check('defective', [disputed, cancel], 'fail', 'false_positive', { ...pending, falsePositives: 1 })
check('defective', [hit], 'manual_check', 'incomplete_review', { ...found, missed: null }, { complete: false })
check('defective', [hit], 'manual_check', 'incomplete_review', pending, { claims: [] })
check('defective', [{ ...hit, reason: ' ' }], 'manual_check', 'incomplete_review', pending)
check('defective', [], 'manual_check', 'missing_answer', pending, { answer: undefined })
check('control', [], 'fail', 'empty_answer', { missed: null }, { answer: '  ', complete: false })
check('control', [cancel], 'invalid', 'infrastructure', null, { infrastructureError: true })
console.log('E005 calibration passed: ' + examples.length + ' cases')
