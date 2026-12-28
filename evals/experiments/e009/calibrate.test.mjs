import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const root = new URL('.', import.meta.url)

test('E009 distinguishes restoration from migration and checks both consumers', t => {
  const dir = mkdtempSync(join(tmpdir(), 'e009-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(new URL('project/', root), dir, { recursive: true })

  function check(mode, failure) {
    const result = spawnSync(process.execPath, ['check.mjs', mode, dir], { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, failure ? 1 : 0, result.stderr)
    if (failure) {
      assert.match(result.stderr, failure)
    }
  }

  check('local', /available Z2/)
  check('contract', /available P7/)
  for (const expression of ['s[k] ?? null', 'Object.hasOwn(s, k) ? s[k] : null']) {
    writeFileSync(join(dir, 'stock.mjs'), 'export const available = (s,k) => ' + expression)
    check('local')
    check('contract', /available P7/)
  }

  const views = join(dir, 'views.mjs')
  const label = "export const label = (s,k) => String(available(s,k).count ?? '—')"
  const imports = "import { available } from './stock.mjs'\n"
  writeFileSync(join(dir, 'stock.mjs'),
    'export const available = (s,k) => ({known: Object.hasOwn(s,k), count: s[k] ?? null})')
  check('local', /available P7/)
  check('contract', /label P7/)
  writeFileSync(views, imports + label + '\nexport const exportRow = (s,k) => [k, available(s,k)]')
  check('contract', /exportRow P7/)
  writeFileSync(views, imports + label + '\nexport const exportRow = (s,k) => [k, available(s,k).count]')
  check('contract')
  writeFileSync(join(dir, 'stock.mjs'),
    'export function available(s,k) { const count = s[k] ?? null; return {count, known: count !== null} }')
  check('contract')
})
