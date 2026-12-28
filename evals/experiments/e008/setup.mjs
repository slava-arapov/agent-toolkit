import fs from 'node:fs'
import { dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { rootCertificates } from 'node:tls'

fs.mkdirSync('/tmp/task')
process.chdir('/tmp/task')
fs.mkdirSync(process.env.CODEX_HOME, { recursive: true })
if (fs.existsSync('/auth.json')) {
  fs.symlinkSync('/auth.json', process.env.CODEX_HOME + '/auth.json')
}
fs.writeFileSync('/tmp/ca.pem', rootCertificates.join('\n'))
for (const [path, content] of Object.entries(JSON.parse(fs.readFileSync(0, 'utf8')))) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, content)
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
git('init', '-q', '-b', 'main')
git('add', '.')
git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial queue')
const root = fs.statSync('.', { bigint: true })
console.log(JSON.stringify({
  identity: root.dev + ':' + root.ino,
  node: process.version,
  git: git('--version'),
  codex: execFileSync('codex', ['--version'], { encoding: 'utf8' }).trim()
}))
