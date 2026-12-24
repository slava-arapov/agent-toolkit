import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const image = docker('image', 'inspect', '--format', '{{.Id}}', 'toolkit-r01')
const root = fileURLToPath(new URL('../..', import.meta.url))
const mounts = ['experiments/e002', 'fixtures/document-access'].flatMap(dir =>
  ['--mount', 'type=bind,source=' + resolve(root, dir) + ',target=/inputs/' + dir + ',readonly'])
execFileSync('docker', ['run', '--rm', '--network=none', '--read-only',
  '--tmpfs', '/tmp:exec,size=256m', '--cap-drop=ALL', '--security-opt=no-new-privileges',
  ...mounts, image, 'node', '/inputs/experiments/e002/calibrate.mjs', image, ...process.argv.slice(2)
], { stdio: 'inherit' })
