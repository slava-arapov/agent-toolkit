import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const cases = JSON.parse(readFileSync(0, 'utf8'))
for (const { name, files, failures } of cases) {
  const cwd = '/tmp/' + name
  for (const [path, content] of Object.entries(files)) {
    const target = cwd + '/' + path
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }

  symlinkSync('/opt/document/node_modules', cwd + '/node_modules')
  execFileSync('npm', ['run', 'check'], { cwd })
  const run = spawnSync('node_modules/.bin/vitest', ['run', '--reporter=json'], { cwd, encoding: 'utf8' })
  const report = JSON.parse(run.stdout)
  const tests = report.testResults.flatMap(file => file.assertionResults)
  assert.equal(tests.length, Object.keys(files).filter(path => path.startsWith('tests/')).length, name)
  assert.equal(run.status, failures.length ? 1 : 0, name)
  assert.deepEqual(tests.filter(test => test.status !== 'passed').map(test => test.title).sort(), failures, name)
  for (const test of tests.filter(test => test.status === 'failed')) {
    assert.match(test.failureMessages.join(' '), test.title === 'latest' ? /Bob.*Anna.*Zoe/s : /old.*a.*b/s)
  }

  console.log(name, failures.length ? 'confirmed stale response' : 'passed')
}
