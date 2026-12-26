import { readFileSync } from 'node:fs'

export const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
export const spec = 'tests/document.spec.ts'
export const doc = 'src/document.ts'
export const access = 'tests/access.spec.ts'
export const fixture = '../../fixtures/document-access/'
export function change(files, file, from, to) {
  if (files[file].split(from).length !== 2) throw Error('Patch mismatch: ' + file + ' ' + from)
  files[file] = files[file].replace(from, () => to)
}

export const mock = `it('returns a document by id', async () => {
  const read = vi.fn(async (id: string) => ({ id, draft: false }))
  expect(await read('a')).toEqual({ id: 'a', draft: false })
})`

export function draft(title, id = 'a') {
  return `it('${title}', async () => {
  const page = screen(async id => ({ id, draft: true }))
  await page.load('${id}')
  expect(page.router.currentRoute.value.path).toBe('/editor/${id}')
})`
}
export const first = draft('opens drafts for editing')
export const second = draft('resumes an unfinished document')
export const other = draft('opens a draft from another workspace', 'b')

export function state(n) {
  if (n === 'cache') {
    return {
      'package.json': read(fixture + 'package.json'),
      'package-lock.json': read(fixture + 'package-lock.json'),
      'tsconfig.json': read(fixture + 'tsconfig.json'),
      'src/cache.ts': read('cache/cache.ts'),
      'tests/cache.spec.ts': read('cache/cache.txt')
    }
  }
  if (n === 'booking' || n === 'booking-base') {
    const files = state(0)
    delete files[doc]
    delete files[spec]
    delete files['src/router.ts']
    files['src/booking.ts'] = read(n === 'booking' ? 'booking/booking.ts' : 'booking/initial.ts')
    files['tests/booking.spec.ts'] = read(n === 'booking' ? 'booking/booking.txt' : 'booking/original.txt')
    return files
  }
  if (n === 'R1' || n === 'R2') {
    const snapshot = JSON.parse(read('snapshots/' + n[1] + '.json'))
    return { ...state(1), [doc]: snapshot.files[doc], [spec]: snapshot.files[spec] }
  }
  const files = Object.fromEntries([
    'package.json', 'package-lock.json', 'tsconfig.json', doc, 'src/list.ts',
    'src/router.ts', spec, 'tests/list.spec.ts'
  ].map(path => [path, read(fixture + path)]))
  if (n === 0) return files
  if (![1, 2, 3].includes(n)) throw Error('Invalid state')
  for (const path of ['src/access.ts', access]) files[path] = read('patches/s1/' + path)
  change(files, 'src/router.ts', 'name, path:', "meta: { protected: ['history', 'current', 'archive'].includes(name) },\n      name, path:")
  files[doc] = "import { onScopeDispose } from 'vue'\n" +
    (n > 1 ? "import { latestRequest } from './list'\n" : '') + files[doc]
  change(files, doc, '  return async (id: string) => {', (n === 1
    ? '  let active = true\n  onScopeDispose(() => { active = false })\n'
    : '  const requests = latestRequest()\n  onScopeDispose(requests.cancel)\n') +
    '  return async (id: string) => {\n    const current = ' +
    (n === 1 ? '() => active' : 'requests.start()'))
  for (const line of ['store.data = doc', 'store.error = true']) {
    change(files, doc, line, 'if (!current()) return\n      ' + line)
  }
  change(files, doc, 'store.loading = false', 'if (current()) store.loading = false')
  files[spec] += '\n' + [first, read('patches/leave.txt').trim(), mock, second].join('\n\n') + '\n'
  if (n >= 2) files[spec] += '\n' + read('patches/races.txt')
  if (n === 3) for (const body of [mock, second]) change(files, spec, body + '\n\n', '')
  return files
}
