import fs from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from './checks.mjs'

export function createRunner(prefix, { details = false } = {}) {
  return function run(tree, types = false) {
    process.chdir(fs.mkdtempSync('/tmp/' + prefix + '-'))
    for (const [file, text] of Object.entries(tree)) {
      fs.mkdirSync(dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
    fs.symlinkSync('/opt/document/node_modules', 'node_modules')

    const result = test(details)
    if (types) {
      const tsc = spawnSync('tsc', ['--noEmit'], { timeout: 30000 })
      if (tsc.error || tsc.signal) {
        throw Error('Incomplete type check')
      }
      result.types = tsc.status === 0
    }

    return result
  }
}
