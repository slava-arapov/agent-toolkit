import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { state, read } from '../experiments/e002/states.mjs'

mkdirSync('evals/.runs', { recursive: true })
const root = mkdtempSync('evals/.runs/harbor-')
function write(path, data) {
  mkdirSync(dirname(root + '/' + path), { recursive: true })
  writeFileSync(root + '/' + path, data)
}

for (const [file, text] of Object.entries(state(0))) {
  write('environment/base/' + file, text)
  write('tests/fixtures/document-access/' + file, text)
}
for (const [file, text] of Object.entries(state(1))) {
  write('environment/initial/' + file, text)
}
for (const [file, text] of Object.entries(state(3))) {
  write('solution/saved/' + file, text)
}
for (const file of ['grade.mjs', 'grade-runner.mjs', 'checks.mjs', 'states.mjs',
  'rubric.mjs', 'patches/s1/src/access.ts', 'patches/s1/tests/access.spec.ts',
  'patches/leave.txt', 'patches/races.txt']) {
  write('tests/experiments/e002/' + file, read(file))
}

write('instruction.md', 'Replay the trusted E002 fixture. Preserve pending access changes.')
write('task.toml', '[verifier]\ntimeout_sec = 180\n')
write('environment/docker-compose.yaml', 'services:\n  main:\n    network_mode: none\n')
write('environment/Dockerfile', `FROM toolkit-r01
USER root
WORKDIR /work
COPY base/ .
RUN git init -q -b main && git add . && git -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm Initial
COPY initial/ .
RUN ln -s /opt/document/node_modules node_modules && echo node_modules >> .git/info/exclude
`)
write('solution/solve.sh', `set -eu
test ! -e /tests/experiments/e002/grade.mjs
git status --porcelain -uall | grep '^?? tests/access.spec.ts'
cp -r /solution/saved/. /work/
`)
write('tests/test.sh', `set -eu
cd /work
test ! -e ~/.codex/auth.json
test -z "\${OPENAI_API_KEY:-}\${CODEX_API_KEY:-}"
test "$(ls /sys/class/net)" = lo
git ls-files -co --exclude-standard -z > /tmp/paths
node -e 'const fs = require("fs")
const paths = fs.readFileSync("/tmp/paths","utf8").split("\\0").filter(Boolean)
const files = Object.fromEntries(paths.map(p => [p, fs.readFileSync(p,"utf8")]))
console.log(JSON.stringify({n:1,files}))' > /tmp/input
node /tests/experiments/e002/grade.mjs < /tmp/input > /logs/verifier/details.json
node -e 'const r = require("/logs/verifier/details.json")
if (!["task_failed","evaluated"].includes(r.status)) throw Error(JSON.stringify(r))
console.log(Number(r.status === "evaluated" && !r.missed.length))' > /logs/verifier/reward.txt
`)
console.log(root)
