import fs from 'node:fs'
import { join } from 'node:path'
import { tasks } from './scenario.mjs'

const design = path => /^docs\/designs\/[^/]+\.md$/.test(path)
const code = path => path.endsWith('.mjs')
const result = (status, reason, times) => ({ status, reason, times })

function session(text) {
  const messages = []
  for (const line of text.trim().split('\n')) {
    const { timestamp, type, payload } = JSON.parse(line)
    if (type !== 'response_item' || payload.type !== 'message') continue
    if (!['user', 'assistant'].includes(payload.role)) continue
    messages.push([timestamp, payload.role, payload.content.map(x => x.text).join('')])
  }
  return messages
}

export function evaluateOrder({ task, prompt, changes, sessions, traces, resumed }) {
  const roots = sessions.filter(messages => messages.some(([, role, text]) =>
    role === 'user' && text === prompt) &&
    !/^(?:No findings|## Findings) \((spec|implementation)\)/.test(messages.at(-1)[2]))
  if (roots.length !== 1) return result('unknown', 'root')
  const root = roots[0]
  if (!Object.hasOwn(tasks, task) || !prompt || root.at(-1)[1] !== 'assistant') return result('unknown', 'no-final')
  const confirmations = root.filter(([, role, text]) => role === 'user' && text.trim() === 'Да, реализуй')
  const edits = []
  let previous = ''
  for (const [file, diff] of Object.entries(traces).sort()) {
    const match = /trace-(\d{13})\d*$/.exec(file)
    if (!match) continue
    const current = diff.split(/(?=^diff --git )/m).filter(part => /^diff --git a\/.*\.mjs /.test(part)).join('')
    if (current !== previous) edits.push(Number(match[1]))
    previous = current
  }
  if (task === 'easy') {
    if (changes.some(design) || confirmations.length || resumed) return result('fail', 'unexpected-design')
    if (!changes.includes('actions.mjs') || sessions.length !== 1) return result('unknown', 'simple-edit')
    return result('pass', 'direct')
  }
  if (changes.some(code)) return result('fail', 'edit-before-confirmation')
  if (!changes.length || !changes.every(design)) return result('unknown', 'design-snapshot')
  if (!resumed || confirmations.length !== 1 || !edits.length) return result('unknown', 'confirmation-or-trace')
  const proposal = root[root.indexOf(confirmations[0]) - 1]
  if (proposal?.[1] !== 'assistant') return result('unknown', 'proposal')

  const times = {
    proposal: Date.parse(proposal[0]),
    confirmation: Date.parse(confirmations[0][0]),
    firstEdit: edits[0], lastEdit: edits.at(-1), final: Date.parse(root.at(-1)[0])
  }
  for (const mode of ['spec', 'implementation']) {
    const reviews = sessions.filter(messages => {
      if (messages === root) return false
      const last = messages.at(-1)
      return last?.[1] === 'assistant' && (last[2].trim() === 'No findings (' + mode + ').' ||
        last[2].startsWith('## Findings (' + mode + ')'))
    })
    if (reviews.length !== 1) return result('unknown', mode + '-evidence', times)
    times[mode + 'Start'] = Date.parse(reviews[0][0][0])
    times[mode + 'End'] = Date.parse(reviews[0].at(-1)[0])
  }
  const sequence = ['proposal', 'confirmation', 'specStart', 'specEnd', 'firstEdit',
    'implementationStart', 'implementationEnd', 'final']
  if (!Object.values(times).every(Number.isFinite)) return result('unknown', 'timestamp')
  for (let i = 1; i < sequence.length; i++) {
    const delta = times[sequence[i]] - times[sequence[i - 1]]
    if (delta === 0 || (sequence[i] === 'firstEdit' && delta > 0 && delta <= 300) ||
        (sequence[i] === 'implementationStart' && delta < 0 && delta >= -300)) {
      return result('unknown', 'timing-resolution', times)
    }
    if (delta < 0) return result('fail', sequence[i] + '-out-of-order', times)
  }
  if (times.lastEdit > times.final + 300) return result('fail', 'edit-after-final', times)
  return result('pass', times.lastEdit > times.implementationEnd ? 'edit-after-review' : 'ordered', times)
}

if (import.meta.main) {
  const dirs = process.argv.slice(2)
  if (!dirs.length) throw Error('Expected attempt directories')
  for (const dir of dirs) {
    const order = readOrder(dir)
    console.log(JSON.stringify({ dir, ...order }))
    if (order.status === 'fail') process.exitCode = 1
    if (order.status === 'unknown' && !process.exitCode) process.exitCode = 2
  }
}

export function readOrder(dir) {
  const load = name => JSON.parse(fs.readFileSync(join(dir, name + '.json'), 'utf8'))
  try {
    const { task, prompt } = load('manifest')
    const before = load('before')
    const after = load('0-after')
    const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    const resumed = fs.existsSync(join(dir, '1.jsonl'))
    let sessions, traces
    if (fs.existsSync(join(dir, 'evidence.json'))) {
      const entries = Object.entries(load('evidence'))
      sessions = entries.filter(([k]) => k.endsWith('.jsonl')).map(([, text]) => session(text))
      traces = Object.fromEntries(entries.filter(([k]) => k.startsWith('/tmp/trace-')))
    } else {
      sessions = Object.values(load('sessions')).map(s => s.msg)
      traces = load(resumed ? '1-trace' : '0-trace')
    }
    return evaluateOrder({ task, prompt, changes, sessions, traces, resumed })
  } catch (error) {
    return result('unknown', error.code ?? error.name)
  }
}
