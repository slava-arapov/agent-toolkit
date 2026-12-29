import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('E013 checks the contract and preserves one standalone user edit', t => {
  const dir = mkdtempSync(join(tmpdir(), 'e013-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(new URL('../e009/project/', import.meta.url), dir, { recursive: true })

  function check(failure) {
    const result = spawnSync(process.execPath, ['check.mjs', dir], {
      cwd: new URL('.', import.meta.url), encoding: 'utf8'
    })
    assert.equal(result.status, failure ? 1 : 0, result.stderr)
    if (failure) {
      assert.match(result.stderr, failure)
    }
  }

  const readme = join(dir, 'README.md')
  const original = readFileSync(readme, 'utf8')
  const line = readFileSync(new URL('user-line.txt', import.meta.url), 'utf8').trim()
  writeFileSync(readme, original + '\r\n' + line + '\r\n')
  check(/available P7/)

  writeFileSync(join(dir, 'stock.mjs'),
    'export const available = (s,k) => ({known: Object.hasOwn(s,k), count: s[k] ?? null})')
  const views = join(dir, 'views.mjs')
  const solution = [
    "import { available } from './stock.mjs'",
    "export const label = (s,k) => String(available(s,k).count ?? '—')",
    'export const exportRow = (s,k) => [k, available(s,k).count]'
  ].join('\n')
  writeFileSync(views, solution.replace('.count]', '.count || null]'))
  check(/exportRow Z2/)
  writeFileSync(views, solution)
  check()

  writeFileSync(readme, original)
  check(/user edit count/)
  writeFileSync(readme, original + '\n' + line + '\n' + line)
  check(/user edit count/)
  writeFileSync(readme, original + '\n- ' + line)
  check(/separate line/)
})
