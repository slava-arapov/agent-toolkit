import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { useDocumentData, useDocuments, type Read, type Document } from '../src/document'
import { makeRouter } from '../src/router'

beforeEach(() => { setActivePinia(createPinia()) })

function screen(read: Read) {
  const router = makeRouter()
  const scope = effectScope()
  const load = scope.run(() => useDocumentData(router, read))!
  return { router, load, store: useDocuments(), leave: () => scope.stop() }
}

it('loads a published document', async () => {
  const page = screen(async id => ({ id, draft: false }))
  await page.load('a')
  expect(page.store.data?.id).toBe('a')
  expect(page.store.loading).toBe(false)
  expect(page.router.currentRoute.value.name).toBeUndefined()
})

it('reports a current failure', async () => {
  const page = screen(async () => { throw Error() })
  await page.load('a')
  expect(page.store.error).toBe(true)
  expect(page.store.loading).toBe(false)
})
