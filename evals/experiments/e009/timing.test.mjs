import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { implementationFiles } from './scenario.mjs'
import { measureEvents } from './timing.mjs'

function edit(path, status = 'completed', type = 'item.completed') {
  return JSON.stringify({ type, item: { type: 'file_change', status, changes: [{ path }] } })
}

test('only the first successful implementation edit counts across split JSON lines', async () => {
  const lines = [
    edit('views.test.mjs'), edit('stock.mjs', 'failed'),
    edit('stock.mjs', 'in_progress', 'item.started'),
    edit('/tmp/task/stock.mjs'), edit('views.mjs')
  ]
  const text = lines.join('\r\n')
  let now = 100
  const stream = Readable.from([text.slice(0, 15), text.slice(15)])
  assert.deepEqual(await measureEvents(stream, now, implementationFiles, () => now += 10), {
    lines, firstEditMs: 40, elapsedMs: [10, 20, 30, 40, 50]
  })
})

test('no recorded implementation edit leaves time unknown', async () => {
  const result = await measureEvents(Readable.from([edit('README.md')]), performance.now(), implementationFiles)
  assert.equal(result.firstEditMs, null)
})

test('a different scenario counts only its configured paths', async () => {
  const lines = [edit('stock.mjs'), edit('other/cart.ts'), edit('./src/cart.ts')]
  const stream = Readable.from([lines.join('\n')])
  let now = 0
  const result = await measureEvents(stream, 0, ['src/cart.ts'], () => ++now)
  assert.equal(result.firstEditMs, 3)
})
