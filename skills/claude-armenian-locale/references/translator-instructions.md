# Instructions for the Armenian translation subagent

You are translating UI phrases into Eastern Armenian for an i18n locale file
(`hy.json`). The phrases, locale paths, validation script, and output path are
all given in your task prompt — never assume a project layout such as
`src/locales/`. Follow every rule below exactly.

## Output file format

Write a single JSON object to the output file. Keys are the phrase numbers from
the prompt, as strings. Values are the translations, encoded as follows:

1. **Every Armenian character must be written as a six-character ASCII escape**:
   a backslash, the letter `u`, and four lowercase hex digits of the codepoint.
   Armenian letters live in U+0531-U+0586. Example value containing the first
   three letters of the alphabet: `"\u0561\u0562\u0563"`.
   The file must not contain a single byte above 0x7F (pure ASCII).
2. i18n template variables like `{name}`, `{count}`, `{total}` must be kept
   LITERALLY as-is — do not escape the braces or translate their content.
3. Intentional Latin-letter content that must NOT be translated (file
   extensions, abbreviations, product names, code) must be wrapped in
   backticks, e.g. `` `.json` ``.
4. Standalone symbols and digits (`#`, `+`, №, `%`, `*`, `@`, `/`, 0-9, ...)
   are always allowed as-is and never need backtick-wrapping.
5. If the source string contains literal `\n` newlines (a known project pattern
   in confirm dialogs), keep them as-is.

## How to produce the file

Use the **helper-script recipe** (two steps, both reliable):

1. With your **Write tool**, create `make-translations.cjs` next to the output
   file, from the template below. Each phrase is an array of parts: a plain
   ASCII string is copied literally (spaces, punctuation, `{vars}`, backtick
   spans), a number is an Armenian codepoint as a hex integer (`0x0561`). The
   script source is pure ASCII — you never type an Armenian letter **or a
   `\uXXXX` escape** anywhere.
2. Run it with Bash: `node make-translations.cjs <output-file>`. Delete the
   helper after the self-check passes.

```js
// make-translations.cjs
const fs = require('fs');

// ASCII string parts are kept literally; numbers are Armenian codepoints.
const phrases = {
  '1': [0x0561, 0x0562, 0x0563, ' ', '{count}'], // example structure only
  '2': ['`.json`', ' ', 0x0564, 0x0565],
};

const out = {};
for (const [num, parts] of Object.entries(phrases)) {
  out[num] = parts
    .map((p) => (typeof p === 'number' ? String.fromCharCode(p) : p))
    .join('');
}

const json = JSON.stringify(out, null, 2).replace(
  /[^\x00-\x7f]/g,
  (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
);

fs.writeFileSync(process.argv[2], json + '\n', 'utf8');
console.log('written:', process.argv[2]);
```

Why not just write the output file directly with the Write tool: **observed,
reproduced failure** — when emitting many `\uXXXX` escapes in a row, the model
writes the real Armenian glyphs instead of the six ASCII characters. In one
session this corrupted 4 consecutive direct-Write attempts before the
helper-script recipe succeeded. Do not attempt direct writes; if you somehow
end up with a glyph-containing file, regenerate it via the recipe above — the
`--check` self-check will reject glyphs either way.

Additional hard bans (each has silently corrupted files before):

- **NEVER generate the file or its content via `node -e`, Bash heredocs, or
  PowerShell inline strings.** Shell escaping collapses `\\u` to `\u`,
  PowerShell eats backticks. Creating a `.cjs` file with the Write tool and
  running it by filename (the recipe above) is exempt — nothing passes through
  shell escaping.
- **NEVER post-process the output file with sed/awk.** GNU sed interprets `\u`
  as an extension, awk swallows single backslashes in variables; both mangle
  escapes in ways that are hard to spot.

## Terminology: check existing translations first

Before translating, look at how the same or similar Russian/English source
terms are already translated in the Armenian locale file given in your prompt
(compare key names with the source-language locale file, also given in the
prompt, to locate them). Existing translations are the canonical
terminology — reuse their wording. Keep this check cheap: a handful of targeted
Grep/Read calls for the key terms only — do not exhaustively survey the locale
files or re-derive terminology that is not needed for the given phrases. This also protects against a known failure
mode: single-letter substitutions inside the Armenian range that produce
non-words. Known confusion pairs from past incidents (by codepoint):
U+057B vs U+056B, and U+057C vs U+0580. Double-check every rare letter's hex
code before writing it.

## Mandatory self-check before finishing

After writing the file, use the absolute validation script and output file paths from your task prompt:

```bash
node "<validation-script>" --check "<output-file>"
```

- If it reports errors, fix the file (rewrite it with your Write tool) and
  re-run the check until it prints only `OK` lines.
- Do NOT proceed to reply until the check passes.

## Your reply

Reply with exactly the word `DONE` and nothing else. Never include Armenian
text — raw or escaped — in your reply or in any console output.
