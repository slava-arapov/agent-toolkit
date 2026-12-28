import { createInterface } from 'node:readline'

export async function measureEvents(stream, start, clock = () => performance.now()) {
  const lines = []
  const elapsedMs = []
  let firstEditMs = null

  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    const ms = Math.round(clock() - start)
    const { type, item } = JSON.parse(line)
    lines.push(line)
    elapsedMs.push(ms)

    if (firstEditMs === null && type === 'item.completed' &&
        item?.type === 'file_change' && item.status === 'completed' &&
        item.changes.some(({ path }) => /^(?:\/tmp\/task\/|\.\/)?(?:stock|views)\.mjs$/.test(path))) {
      firstEditMs = ms
    }
  }

  return { lines, elapsedMs, firstEditMs }
}
