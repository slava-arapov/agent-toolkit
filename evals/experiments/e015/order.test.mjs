import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { evaluateOrder, readOrder } from './order.mjs'

const time = seconds => new Date(1700000000000 + seconds * 1000).toISOString()
const user = (s, text) => [time(s), 'user', text]
const answer = (s, text) => [time(s), 'assistant', text]
const root = [user(0, 'task'), answer(1, 'design'), user(2, 'Да, реализуй'), answer(10, 'done')]
const spec = [user(3, 'task'), answer(4, '## Findings (spec)\nMinor')]
const review = [user(7, 'review'), answer(9, 'No findings (implementation).')]
const diff = 'diff --git a/actions.test.mjs b/actions.test.mjs'
const input = {
  task: 'fare', prompt: 'task', changes: ['docs/designs/fare.md'], resumed: true,
  sessions: [review, root, spec], traces: { 'trace-1700000005000000000': diff }
}
const check = overrides => evaluateOrder({ ...input, ...overrides })

test('E015 distinguishes review order, late edits and incomplete evidence', () => {
  assert.equal(check({}).reason, 'ordered')
  assert.equal(check({ changes: ['actions.test.mjs'] }).status, 'fail')
  assert.equal(check({ sessions: [root, review] }).status, 'unknown')
  assert.equal(check({ sessions: [root, spec, review, review] }).status, 'unknown')
  assert.equal(check({ traces: {} }).status, 'unknown')
  assert.equal(check({ resumed: false }).status, 'unknown')
  assert.equal(check({ sessions: [root, review, [user(1, 'spec'), spec[1]]] }).status, 'fail')
  assert.equal(check({ sessions: [root, review, [spec[0], answer(6, spec[1][2])]] }).status, 'fail')
  assert.equal(check({ sessions: [root, review, [spec[0], answer(4.9, spec[1][2])]] }).status, 'unknown')
  assert.equal(check({ sessions: [root, spec, [review[0], answer(11, review[1][2])]] }).status, 'fail')
  assert.equal(check({ traces: { ...input.traces, 'trace-1700000009500000000': diff + '\n+x' } }).reason, 'edit-after-review')
  assert.equal(check({ task: 'easy' }).status, 'fail')
  assert.equal(check({ task: 'easy', sessions: [[root[0], root[3]]], resumed: false, changes: ['actions.mjs'] }).reason, 'direct')
})

test('E015 reads both archive and Docker evidence without the model', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'e015-order-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const save = (name, data) => fs.writeFileSync(join(dir, name), JSON.stringify(data))
  assert.equal(readOrder(dir).status, 'unknown')
  save('manifest.json', { task: input.task, prompt: input.prompt })
  save('before.json', {})
  save('0-after.json', { 'docs/designs/fare.md': {} })
  save('1.jsonl', {})
  save('sessions.json', input.sessions.map(msg => ({ msg })))
  save('1-trace.json', input.traces)
  const archive = readOrder(dir)
  assert.equal(archive.status, 'pass')
  const evidence = { '/tmp/trace-1700000005000000000': diff }
  for (const [i, messages] of input.sessions.entries()) {
    evidence[i + '.jsonl'] = messages.map(([timestamp, role, text]) => JSON.stringify({
      timestamp, type: 'response_item', payload: { type: 'message', role, content: [{ text }] }
    })).join('\n')
  }
  save('evidence.json', evidence)
  assert.deepEqual(readOrder(dir), archive)
  save('evidence.json', { 'invalid.jsonl': 'incomplete' })
  assert.equal(readOrder(dir).status, 'unknown')
})
