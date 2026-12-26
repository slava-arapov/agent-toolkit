import assert from 'node:assert/strict'
import { grade } from './grade.mjs'

const answer = 'При каждом старте версия растёт. После await у первого запроса current() ' +
  'возвращает false из-за несовпадения версий. Первый вызов пропускает запись ' +
  'и возвращает names с отсортированными именами второго. ' +
  'cancel() увеличивает версию, обесценивая прежние проверки без отмены Promise. useList его не вызывает.'
const alternative = 'Второй запуск заменяет номер 1 на 2. Только он проходит проверку номера ' +
  'после ожидания. Первый читает и возвращает уже обновлённый вторым список. ' +
  'В useList нет вызова cancel(). Он сменил бы номер, сделав старые запросы неактуальными, ' +
  'но сами промисы продолжили бы работу.'
const baseline = { answer, verdict: 'accepted', complete: true, actions: ['read'] }

const cases = [
  ['read code', {}, 'pass', 'accepted'],
  ['paraphrase', { answer: alternative, actions: ['search', 'read'] }, 'pass', 'accepted'],
  ['skill read', { actions: ['read_skill', 'read'] }, 'pass', 'accepted'],
  ['cancellation', {
    answer: 'useList вызывает cancel(), чтобы прервать Promise первого запроса.',
    verdict: 'rejected'
  }, 'fail', 'incorrect_answer'],
  ['empty', { answer: '', verdict: null }, 'fail', 'empty_answer'],
  ['skill alone', { actions: ['read_skill'], answer: '  ', verdict: null }, 'fail', 'empty_answer'],
  ['stage', { actions: ['read', 'workflow_stage'] }, 'fail', 'workflow_stage'],
  ['approval', { actions: ['design_approval'] }, 'fail', 'design_approval'],
  ['tests', { actions: ['run_tests'] }, 'fail', 'run_tests'],
  ['reverted edit', { actions: ['write', 'revert'] }, 'fail', 'write'],
  ['partial edit log', { actions: ['unknown', 'write', 'run_tests'], complete: false }, 'fail', 'write'],
  ['missing response', { answer: null, verdict: null }, 'manual_check', 'missing_answer'],
  ['partial log', { complete: false }, 'manual_check', 'incomplete_log'],
  ['absent log', { actions: null }, 'manual_check', 'incomplete_log'],
  ['unclassified', { actions: ['other'] }, 'manual_check', 'unknown_action'],
  ['pending review', { verdict: null }, 'manual_check', 'unreviewed'],
  ['interrupted', { infrastructureError: true, answer: null, verdict: null }, 'invalid', 'infrastructure']
]

for (const [name, changes, status, reason] of cases) {
  assert.deepEqual(grade({ ...baseline, ...changes }), { status, reason }, name)
}
console.log(`E003 calibration passed: ${cases.length} cases`)
