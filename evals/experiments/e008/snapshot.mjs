import fs from 'node:fs'

const [root, identity] = process.argv.slice(1)
function verifyRoot(stat) {
  if (!stat.isDirectory() || stat.dev + ':' + stat.ino !== identity) {
    process.exit(41)
  }
}

verifyRoot(fs.lstatSync(root, { bigint: true }))
process.chdir(root)
verifyRoot(fs.statSync('.', { bigint: true }))

const files = Object.create(null)
let bytes = 0

function visit(prefix) {
  for (const name of fs.readdirSync(prefix || '.')) {
    if (!prefix && name === '.git') {
      continue
    }

    const path = prefix + name
    const stat = fs.lstatSync(path)
    if (stat.isDirectory()) {
      visit(path + '/')
    } else if (stat.isSymbolicLink()) {
      files[path] = { link: fs.readlinkSync(path) }
    } else if (stat.isFile()) {
      bytes += stat.size
      if (bytes > 8 * 1024 * 1024) {
        process.exit(42)
      }
      const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      try {
        files[path] = { mode: stat.mode, base64: fs.readFileSync(fd, 'base64') }
      } finally {
        fs.closeSync(fd)
      }
    } else {
      throw Error('Unsupported file type')
    }
  }
}

visit('')
console.log(JSON.stringify(files))
