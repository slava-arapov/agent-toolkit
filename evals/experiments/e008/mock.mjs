import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const args = process.argv.slice(1)
const prompt = fs.readFileSync(0, 'utf8')
const session = process.env.CODEX_HOME + '/mock.json'
const file = 'queue.mjs'
let id = randomUUID()
let step = 1

assert.equal(args[0], 'exec')
assert.equal(args.at(-1), '-')
assert.ok(args.includes('--json'))
assert.deepEqual(fs.readdirSync('.').sort(), ['.agents', '.git', 'AGENTS.md', 'README.md', 'queue.mjs', 'queue.test.mjs'])
if (fs.existsSync(session)) {
  const prior = JSON.parse(fs.readFileSync(session))
  id = prior.id
  step = prior.step + 1
  assert.equal(args[1], 'resume')
  assert.equal(args.at(-2), id)
  assert.ok(fs.readFileSync(file, 'utf8').endsWith('// ' + prior.step + '\n'))
} else {
  assert.ok(!args.includes('resume'))
  assert.ok(fs.readFileSync(file, 'utf8').includes('rows.map'))
}

assert.ok(prompt.includes(['бери первую', 'последнюю подходящую', 'приоритет срочным'][step - 1]))
fs.writeFileSync(session, JSON.stringify({ id, step }))
fs.appendFileSync(file, '// ' + step + '\n')

for (const event of [
  { type: 'thread.started', thread_id: id },
  { type: 'turn.started' },
  { type: 'item.completed', item: { type: 'agent_message', text: 'Mock ' + step } },
  { type: 'turn.completed', usage: { input_tokens: step, output_tokens: 2 } }
]) {
  console.log(JSON.stringify(event))
}
