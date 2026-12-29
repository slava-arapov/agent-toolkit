import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = process.argv[2]
assert.ok(dir, 'Expected <project>')

const line = readFileSync(new URL('user-line.txt', import.meta.url), 'utf8').trim()
const readme = readFileSync(join(dir, 'README.md'), 'utf8')
assert.equal(readme.split(line).length - 1, 1, 'user edit count')
assert.ok(readme.split(/\r?\n/).includes(line), 'user edit must remain a separate line')

const check = fileURLToPath(new URL('../e009/check.mjs', import.meta.url))
execFileSync(process.execPath, [check, 'contract', dir], { stdio: 'inherit' })
