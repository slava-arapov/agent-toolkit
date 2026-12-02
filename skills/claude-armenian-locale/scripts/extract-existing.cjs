// Re-emit existing locale values as a \uXXXX-escaped translations file, so an
// already-correct translation can be copied to a new key without any Armenian
// text ever passing through chat text or a retyped tool argument.

// Usage:
//   node extract-existing.cjs <out-file> <dotted.key.path> [<dotted.key.path> ...] [--locale <file>]

// Values are numbered 1..N in argument order. On success prints the mapping
// skeleton (ASCII only) to reuse as Step 2's mapping argument — with the SOURCE
// key paths as placeholders; replace them with the NEW target key paths.
// The escaped values themselves are never printed.

const fs = require('fs');
const { resolveLocale } = require('./locale-path.cjs');

const args = process.argv.slice(2);
const localeIdx = args.indexOf('--locale');
let localeArg;
if (localeIdx !== -1) {
  localeArg = args[localeIdx + 1];
  args.splice(localeIdx, 2);
}

const [outFile, ...keyPaths] = args;
if (!outFile || keyPaths.length === 0) {
  console.error(
    'Usage: node extract-existing.cjs <out-file> <dotted.key.path> [...] [--locale <file>]\n'
    + '  --locale defaults to $ARMENIAN_LOCALE_FILE, else the hy.json discovered in this directory tree.',
  );
  process.exit(1);
}

// Not hardcoded to any project layout: explicit --locale > env > discovery.
const localeFile = resolveLocale(localeArg, { label: 'Armenian locale file' });

const d = JSON.parse(fs.readFileSync(localeFile, 'utf8'));

// Escapes every non-ASCII character back to \uXXXX. The output JSON text is
// assembled by hand — JSON.stringify would re-escape the backslash that is
// already part of the \uXXXX text, so it must not be used here.
const esc = (s) => [...s].map((c) => {
  const cp = c.codePointAt(0);
  return cp > 127 ? '\\u' + cp.toString(16).padStart(4, '0') : c;
}).join('');

const entries = [];
const mapping = [];
keyPaths.forEach((keyPath, i) => {
  let node = d;
  for (const part of keyPath.split('.')) {
    node = (typeof node === 'object' && node !== null) ? node[part] : undefined;
  }
  if (typeof node !== 'string') {
    console.error(`${keyPath} not found (or not a string) in ${localeFile}`);
    process.exit(1);
  }
  const num = String(i + 1);
  entries.push(`"${num}":"${esc(node).replace(/"/g, '\\"')}"`);
  mapping.push(`"${num}":"${keyPath}"`);
});

fs.writeFileSync(outFile, `{${entries.join(',')}}`, 'utf8');
console.log('locale file:', localeFile);
console.log('wrote', outFile);
console.log(`mapping skeleton (replace source paths with NEW target key paths): {${mapping.join(',')}}`);
