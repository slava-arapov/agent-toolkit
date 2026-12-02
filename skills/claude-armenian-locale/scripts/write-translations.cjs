// Usage:
//   node write-translations.cjs <translations-file> '<mapping-json>' [locale-file]
//   node write-translations.cjs --check <translations-file>

// translations-file : path to a JSON file containing  { "1": "Հ...", "2": "..." }
//                     This file must be produced programmatically (a subagent's Write
//                     tool call, or a node script's fs.writeFileSync) — never created by
//                     typing or pasting its Armenian content into a shell command.
//                     Taking a file path instead of inline JSON removes the one step
//                     where Claude previously had to regenerate \uXXXX escape text
//                     between two tool calls — exactly where corruption has been
//                     observed in practice.
// mapping-json      : number -> dotted key path  { "1": "manage.labs.columns.title" }
// locale-file       : path to the JSON locale file. Optional — when omitted it is
//                     taken from $ARMENIAN_LOCALE_FILE, otherwise discovered by
//                     searching the working directory for hy.json (see
//                     locale-path.cjs). Nothing about the project layout is
//                     hardcoded; an ambiguous search is an error, not a guess.

// --check mode validates the translations file (raw-glyph guard + per-value letter
// check) without touching any locale file. The translation subagent runs it as a
// self-check before finishing, so corrupted output is fixed inside the subagent
// instead of costing a retry round-trip through the main agent.

const fs = require('fs');
const { resolveLocale } = require('./locale-path.cjs');

const isArmenian = (cp) => (cp >= 0x0531 && cp <= 0x058F) || (cp >= 0xFB13 && cp <= 0xFB17);

const fmtChars = (chars) => [...new Set(chars)]
  .map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`)
  .join(', ');

// Guard against the exact failure mode this file-based interface exists to prevent:
// the translations file ending up with *decoded* Armenian glyphs instead of \uXXXX
// escapes. JSON.parse can't catch this on its own — `"ա"` and a literal "ա"
// parse to the identical JS string — so this check runs on the raw, pre-parse file
// content, and fires even when the resulting characters would otherwise validate
// as correct Armenian.
function assertNoRawArmenian(raw, label) {
  const offenders = [...raw].filter((c) => isArmenian(c.codePointAt(0)));
  if (offenders.length) {
    console.error(
      `${label} contains literal Armenian characters: ${fmtChars(offenders)}\n\n`
      + 'This file must be pure ASCII — Armenian characters must arrive as \\uXXXX escapes (e.g. \\u0561), never as decoded glyphs, '
      + 'even if those glyphs happen to be correct.\n'
      + 'Something wrote decoded text into this file instead of \\uXXXX escapes (see Step 1/Step 1b).\n'
      + 'Re-run that extraction/translation step so it writes escape output directly, and do not hand-edit this file.',
    );
    process.exit(1);
  }
}

// A lookalike-substitution error can only happen between LETTERS of different
// scripts (ա -> a, կ -> k, ...). Digits, punctuation, symbols, and whitespace have
// no Armenian lookalikes, so they are always accepted without a whitelist. i18n
// template variables ({varName}) and backtick-wrapped literal spans (`.json`) are
// intentional non-Armenian content and are stripped before validation.
function findBadLetters(rawValue) {
  const textToValidate = rawValue.replace(/\{[^}]+\}/g, '').replace(/`[^`]*`/g, '');
  return [...textToValidate].filter((c) => {
    const cp = c.codePointAt(0);
    if (isArmenian(cp)) return false;
    if (!/\p{L}/u.test(c)) return false; // not a letter in any script - always OK
    return true; // a non-Armenian letter - likely a lookalike substitution
  });
}

function usage() {
  console.error(
    "Usage: node write-translations.cjs <translations-file> '<mapping-json>' [locale-file]\n"
    + '       node write-translations.cjs --check <translations-file>\n'
    + '  locale-file defaults to $ARMENIAN_LOCALE_FILE, else the hy.json discovered in this directory tree.',
  );
  process.exit(1);
}

if (process.argv[2] === '--check') {
  const file = process.argv[3];
  if (!file) usage();
  const raw = fs.readFileSync(file, 'utf8');
  assertNoRawArmenian(raw, `translations file (${file})`);
  const translations = JSON.parse(raw);
  let failed = false;
  for (const [num, value] of Object.entries(translations)) {
    if (typeof value !== 'string') {
      console.error(`${num} BAD — value is not a string`);
      failed = true;
      continue;
    }
    const bad = findBadLetters(value);
    if (bad.length) {
      console.error(`${num} BAD — non-Armenian letters found (possible corrupted/foreign text): ${fmtChars(bad)}`);
      failed = true;
    } else {
      console.log('OK', num);
    }
  }
  process.exit(failed ? 1 : 0);
}

const [,, translationsFile, mappingJson, localeArg] = process.argv;

if (!translationsFile || !mappingJson) usage();

const localeFile = resolveLocale(localeArg, { label: 'Armenian locale file' });
console.log('locale file:', localeFile);

const translationsRaw = fs.readFileSync(translationsFile, 'utf8');
assertNoRawArmenian(translationsRaw, `translations file (${translationsFile})`);

const translations = JSON.parse(translationsRaw);
const mapping = JSON.parse(mappingJson);

const d = JSON.parse(fs.readFileSync(localeFile, 'utf8'));

for (const [num, keyPath] of Object.entries(mapping)) {
  const rawValue = translations[num];

  if (typeof rawValue !== 'string') {
    console.error(`${keyPath} BAD — no translation numbered "${num}" in ${translationsFile}`);
    process.exit(1);
  }

  const bad = findBadLetters(rawValue);
  if (bad.length) {
    console.error(`${keyPath} BAD — non-Armenian letters found (possible corrupted/foreign text): ${fmtChars(bad)}`);
    process.exit(1);
  }

  // Backtick-wrapped spans (e.g. `.json`) mark intentional literal ASCII/technical
  // content — unwrap them for the value actually written to the locale file.
  const value = rawValue.replace(/`([^`]*)`/g, '$1');

  const parts = keyPath.split('.');
  let node = d;
  for (const part of parts.slice(0, -1)) {
    // Object.hasOwn (not `=== undefined`): inherited names like "sub" or "at"
    // resolve to String/Object.prototype methods and previously caused a silent
    // no-op write that still reported OK.
    if (!Object.hasOwn(node, part)) node[part] = {};
    node = node[part];
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      console.error(`${keyPath} BAD — path segment "${part}" is not a plain object in ${localeFile}; refusing to overwrite`);
      process.exit(1);
    }
  }
  node[parts.at(-1)] = value;

  console.log('OK', keyPath);
}

const unused = Object.keys(translations).filter((num) => !(num in mapping));
if (unused.length) {
  console.warn(`warning: translation number(s) ${unused.join(', ')} are not referenced by the mapping and were NOT written`);
}

fs.writeFileSync(localeFile, `${JSON.stringify(d, null, 4)}\n`, 'utf8');
