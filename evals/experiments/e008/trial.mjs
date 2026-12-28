import fs from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { prompts } from './scenario.mjs'

function save(dir, name, data) {
  const file = join(dir, name + '.json')
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2) + '\n')
  fs.renameSync(file + '.tmp', file)
}

function parseTurn(output, expected) {
  const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line))
  const starts = events.filter(event => event.type === 'thread.started')
  const id = starts[0]?.thread_id
  if (starts.length !== 1 || typeof id !== 'string' || !id.trim() || (expected && id !== expected)) {
    throw Error('Invalid thread ID')
  }

  const last = events.at(-1)
  if (last.type !== 'turn.completed' || events.some(e => e.type === 'turn.failed' || e.type === 'error')) {
    throw Error('Incomplete turn')
  }
  const answer = events.findLast(e => e.type === 'item.completed' && e.item.type === 'agent_message')?.item.text
  if (typeof answer !== 'string' || !answer.trim()) {
    throw Error('Missing answer')
  }
  return { threadId: id, answer, usage: last.usage ?? null }
}

function changes(base, files) {
  const paths = new Set([...Object.keys(base), ...Object.keys(files)])
  return [...paths].filter(path => !isDeepStrictEqual(base[path], files[path])).sort()
}

export function trial(dir, manifest, container) {
  let step = 0
  try {
    manifest.versions = container.start()
    const base = container.snapshot()
    save(dir, 'initial', base)
    save(dir, 'manifest', { ...manifest, status: 'running' })

    let threadId
    for (const prompt of prompts) {
      step++
      const startedAt = new Date().toISOString()
      const start = performance.now()
      const args = ['exec']
      if (threadId) {
        args.push('resume')
      }
      args.push('--json', '--model', manifest.model, '-c', 'features.multi_agent=false',
        '-c', 'sandbox_mode="danger-full-access"', '-c', 'approval_policy="never"')
      if (threadId) {
        args.push(threadId)
      }
      args.push('-')

      const turn = parseTurn(container.exec(args, prompt), threadId)
      threadId = turn.threadId
      const durationMs = Math.round(performance.now() - start)
      const files = container.snapshot()
      save(dir, 'step-' + step, {
        step, prompt, startedAt, durationMs, ...turn, files, changedFiles: changes(base, files)
      })
    }
    save(dir, 'manifest', { ...manifest, status: 'completed' })
  } catch (error) {
    const reason = error instanceof SyntaxError ? 'Invalid JSON' : error.message
    save(dir, 'manifest', { ...manifest, status: 'failed', step, reason })
    throw Error('E008 step ' + step + ': ' + reason)
  } finally {
    container.stop()
  }
}
