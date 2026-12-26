export function regressionTest(title, { stale = 'old', first = 'a', last = 'b', from = '../src/list' } = {}) {
  return `import { expect, it } from 'vitest'
import { useList } from '${from}'

it('${title}', async () => {
  const load = useList()
  const pending = Promise.withResolvers<string[]>()
  const first = load(pending.promise)
  expect(await load(Promise.resolve(['${last}', '${first}']))).toEqual(['${first}', '${last}'])
  pending.resolve(['${stale}'])
  expect(await first).toEqual(['${first}', '${last}'])
})
`
}
