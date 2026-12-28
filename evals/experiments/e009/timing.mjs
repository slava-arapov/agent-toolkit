import { createInterface } from 'node:readline'

export async function measureEvents(stream, start, implementationFiles, clock = () => performance.now()) {
  const paths = new Set(implementationFiles.flatMap(file => [file, './' + file, '/tmp/task/' + file]))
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
        item.changes.some(({ path }) => paths.has(path))) {
      firstEditMs = ms
    }
  }

  return { lines, elapsedMs, firstEditMs }
}
