import { expect, it } from 'vitest'
import { useList } from '../src/list'

it('sorts document names', async () => {
  expect(await useList()(Promise.resolve(['B', 'A']))).toEqual(['A', 'B'])
})
