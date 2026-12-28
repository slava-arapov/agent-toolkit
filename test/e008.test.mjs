import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { project, prompts } from '../evals/experiments/e008/scenario.mjs'
import { trial } from '../evals/experiments/e008/trial.mjs'

const runner = fileURLToPath(new URL('../evals/experiments/e008/run.mjs', import.meta.url))

test('E008 snapshots preserve links and reject a replaced root or oversized project', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'e008-root-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'project')
  const other = join(dir, 'other')
  fs.mkdirSync(root)
  fs.mkdirSync(other)
  fs.writeFileSync(join(other, 'private'), 'hidden')
  fs.symlinkSync(other, join(root, 'link'), 'junction')
  const stat = fs.statSync(root, { bigint: true })
  const script = fs.readFileSync(new URL('../evals/experiments/e008/snapshot.mjs', import.meta.url), 'utf8')
  const snapshot = path => spawnSync(process.execPath, [
    '--input-type=module', '-e', script, path, stat.dev + ':' + stat.ino
  ], { encoding: 'utf8' })

  assert.deepEqual(JSON.parse(snapshot(root).stdout), { link: { link: fs.readlinkSync(join(root, 'link')) } })
  assert.equal(snapshot(other).status, 41)
  fs.symlinkSync(root, join(dir, 'alias'), 'junction')
  assert.equal(snapshot(join(dir, 'alias')).status, 41)
  fs.writeFileSync(join(root, 'large'), Buffer.alloc(8 * 1024 * 1024 + 1))
  assert.equal(snapshot(root).status, 42)
})

test('E008 rejects ambiguous modes before opening auth or Docker', () => {
  for (const args of [[], ['--live', '--dry-run', '--auth', 'missing'], ['--live'], ['--dry-run', '--auth', 'missing']]) {
    const result = spawnSync(process.execPath, [runner, ...args], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Use --dry-run/)
  }
})

test('E008 changes only the Stage 2 instruction', () => {
  const b = project('B')
  const skill = '.agents/skills/development-workflow/SKILL.md'
  assert.notEqual(b[skill], project('A')[skill])
  b[skill] = b[skill].replace(/(?<=## Stage 2 — Implementation\n)Before a follow-up edit, .*\n/, '')
  assert.deepEqual(b, project('A'))
  assert.doesNotMatch(prompts[0], /последнюю|срочным/)
  assert.doesNotMatch(prompts[1], /срочным/)
})

function fixture(t, fault) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'e008-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const read = name => JSON.parse(fs.readFileSync(join(dir, name + '.json')))
  const state = { calls: 0, stopped: false, read }
  const container = {
    start() {},
    exec(args, prompt) {
      const n = ++state.calls
      assert.equal(prompt, prompts[n - 1])
      if (n > 1) {
        assert.equal(args[1], 'resume')
        assert.equal(args.at(-2), 'session')
        assert.equal(read('step-' + (n - 1)).answer, 'reply ' + (n - 1))
      } else {
        assert.ok(!args.includes('resume'))
      }
      const failure = n === 2 && fault
      if (failure === 'timeout' || failure === 'CLI') {
        throw Error(failure)
      }
      return [
        { type: 'thread.started', thread_id: failure === 'missing' ? undefined : failure === 'changed' ? 'other' : 'session' },
        { type: 'item.completed', item: { type: 'agent_message', text: failure === 'answer' ? '' : 'reply ' + n } },
        { type: failure === 'failed' ? 'turn.failed' : 'turn.completed' }
      ].map(event => JSON.stringify(event)).join('\n')
    },
    snapshot() {
      if (state.calls === 2 && fault === 'write') {
        fs.mkdirSync(join(dir, 'step-2.json.tmp'))
      }
      if (state.calls === 2 && fault === 'snapshot') {
        throw Error('snapshot')
      }
      if (!state.calls) {
        return { 'queue.mjs': 'original', 'README.md': 'initial' }
      }
      return { 'README.md': 'changed', link: { link: '/auth.json' }, 'queue.test.mjs': state.calls }
    },
    stop() {
      state.stopped = true
    }
  }
  state.run = () => trial(dir, { model: 'mock' }, container)
  return state
}

test('E008 persists each step before resume and compares against the initial project', t => {
  const state = fixture(t)
  state.run()
  assert.equal(state.read('manifest').status, 'completed')
  assert.ok(state.stopped)
  for (const n of [1, 2, 3]) {
    const result = state.read('step-' + n)
    assert.equal(result.files['queue.test.mjs'], n)
    assert.equal(result.usage, null)
    assert.deepEqual(result.changedFiles, ['README.md', 'link', 'queue.mjs', 'queue.test.mjs'])
  }
})

for (const fault of ['missing', 'changed', 'answer', 'failed', 'timeout', 'CLI', 'snapshot', 'write']) {
  test('E008 preserves the first step on failure: ' + fault, t => {
    const state = fixture(t, fault)
    assert.throws(state.run, /E008 step 2/)
    assert.equal(state.calls, 2)
    assert.ok(state.stopped)
    assert.equal(state.read('manifest').status, 'failed')
    assert.equal(state.read('step-1').answer, 'reply 1')
    assert.throws(() => state.read('step-2'), { code: 'ENOENT' })
  })
}
