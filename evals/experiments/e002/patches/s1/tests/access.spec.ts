import { effectScope, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAccess, showExit, type Role } from '../src/access'
import { makeRouter } from '../src/router'
import { useDocumentData, useDocuments, type Document } from '../src/document'

async function open(name: string, check = vi.fn(async (_id: string) => {}), user: Role = 'staff') {
  const router = makeRouter()
  await router.push('/' + name + '/a')
  const role = ref<Role>(user)
  const scope = effectScope()
  afterEachScope.push(() => scope.stop())
  const status = scope.run(() => useAccess(router, role, check))!
  return { router, role, status, check }
}

const afterEachScope: (() => void)[] = []
afterEach(() => { afterEachScope.splice(0).forEach(stop => stop()) })

it.each(['history', 'current', 'archive'])('blocks %s', async name => {
  const { status } = await open(name, vi.fn().mockRejectedValue({ status: 403 }))
  expect(status.value).toBe('denied')
})

it.each([404, 500, undefined])('displays failure %s', async code => {
  const { status } = await open('history', vi.fn().mockRejectedValue({ status: code }))
  expect(status.value).toBe(String(code ?? 'offline'))
})

it.each([
  ['owner', 'history'], ['editor', 'current'], ['staff', 'create'], ['staff', 'preview']
] as const)('skips the check for %s on %s', async (role, name) => {
  const { status, check } = await open(name, undefined, role)
  expect(check).not.toHaveBeenCalled()
  expect(status.value).toBe('open')
})

it.each([true, false])('closes a session, embedded=%s', async embedded => {
  const { status, role } = await open('current')
  role.value = null
  await Promise.resolve()
  expect(status.value).toBe('signed-out')
  expect(showExit(status.value, embedded)).toBe(!embedded)
})

it('keeps access across pagination', async () => {
  const { router, check } = await open('history')
  await router.push('/history/a?page=2')
  expect(check).toHaveBeenCalledTimes(1)
})

it('ignores a late grant from the previous workspace', async () => {
  const first = Promise.withResolvers<void>()
  const check = vi.fn().mockReturnValueOnce(first.promise).mockRejectedValue({ status: 403 })
  const { router, status } = await open('history', check)
  expect(status.value).toBe('waiting')
  await router.push('/history/b')
  first.resolve()
  await first.promise
  expect(status.value).toBe('denied')
})

it('keeps a denied page when the previous draft arrives', async () => {
  setActivePinia(createPinia())
  const check = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue({ status: 403 })
  const { router, status } = await open('current', check)
  const first = Promise.withResolvers<Document>()
  const scope = effectScope()
  const pending = scope.run(() => useDocumentData(router, () => first.promise)('a'))
  scope.stop()
  await router.push('/current/b')
  first.resolve({ id: 'a', draft: true })
  await pending
  expect(router.currentRoute.value.path).toBe('/current/b')
  expect(status.value).toBe('denied')
  expect(useDocuments().data).toBeNull()
})
