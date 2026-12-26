import fs from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from './checks.mjs'

export function createRunner(prefix, { details = false, diagnostics = false } = {}) {
  return function run(tree, types = false) {
    process.chdir(fs.mkdtempSync('/tmp/' + prefix + '-'))
    for (const [file, text] of Object.entries(tree)) {
      fs.mkdirSync(dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
    fs.symlinkSync('/opt/document/node_modules', 'node_modules')

    const result = test(details)
    if (types) {
      const tsc = spawnSync('tsc', ['--noEmit'], { timeout: 30000, encoding: 'utf8' })
      if (tsc.error || tsc.signal) {
        throw Error('Incomplete type check')
      }
      result.types = tsc.status === 0
      if (diagnostics && !result.types) {
        result.diagnostics = tsc.stdout.slice(0, 1000)
      }
    }

    return result
  }
}
