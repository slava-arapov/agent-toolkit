# Why the armenian-locale workflow is shaped the way it is

Background reference for `SKILL.md`. Read this when you need to understand or
challenge one of the hard rules — the rules themselves live in `SKILL.md`.

## The two compounding problems

Armenian (U+0530-U+058F) has two problems that compound:

1. **Tokenizer bug** ([#17357](https://github.com/anthropics/claude-code/issues/17357)) —
   Claude occasionally substitutes Armenian characters with visually similar
   Latin/Cyrillic ones while generating text.
2. **Silent corruption** — substituted characters look identical in rendered
   output, so visual inspection cannot catch it.

The fix is to move Armenian only as `\uXXXX` escapes (pure ASCII) inside
**files**, and to verify every codepoint mechanically before writing.

## Why files, never retyped text

Requesting escapes is not enough on its own. The corruption reappears any time
Claude has to *regenerate* `\uXXXX` text token-by-token in a second tool call
(e.g. copying a printed value into the next command) — generation can silently
re-render the escape as the decoded glyph, even when deliberately copying
verbatim. `JSON.parse` cannot catch this after the fact: a literal Armenian
letter and its `\uXXXX` escape parse to the identical JS string. That is why
the translations payload moves through a **file**, never through text retyped
between tool calls, and why `write-translations.cjs` independently checks the
raw, pre-parse file content for literal Armenian characters.

Confirmed instances (2026-07-16 testing session):
- An escaped Armenian example inside a subagent prompt template decoded into
  raw glyphs during prompt generation, priming the subagent to write raw
  glyphs into its output file (caught by the raw-glyph guard).
- The same decoding happened while authoring a documentation file containing
  an escaped example. Assume it WILL happen; never let Armenian (raw or
  escaped) pass through generated prompts, chat text, or console output.

## Why the subagent prompt contains no formatting rules

The Step 1 prompt used to embed the full output-format specification, including
an escaped Armenian example. Because the main agent regenerates that template
on every use, the example was a standing corruption vector (see above). The
rules now live in the static file `translator-instructions.md`, which the
subagent Reads directly — static file content is never regenerated, so it
cannot decay. The prompt only carries the phrase list (source-language text)
and the output path.

## Why the subagent must use its Write tool, not shell scripts

The Bash tool collapses `\\` to `\` when it builds the shell command — even
inside a `<<'EOF'` heredoc, which should otherwise be literal. A JS line like
`'\\u' + hex` silently loses a backslash and either throws
`SyntaxError: Invalid Unicode escape sequence` or produces subtly wrong output.
PowerShell adds its own hazard: the backtick is its escape character, so
backtick-wrapped literal spans get eaten. Both failure modes were observed in
a real subagent transcript (4 failed attempts in a row). The Write tool
reproduces content 1:1 and is the only safe path. The same rule applies to the
main agent: any helper script containing backslash sequences must be created
with the Write tool and only *run* with Bash.

## Why `JSON.parse` -> edit -> `JSON.stringify` round-trips are forbidden

`JSON.parse` decodes `\uXXXX` to real glyphs; `JSON.stringify` does NOT
re-escape codepoints above 127 — it writes raw UTF-8 glyphs. So a pure-ASCII
translations file silently becomes a file with decoded Armenian, which the
raw-glyph guard then rejects (after the file is already corrupted and needs a
repair pass). `JSON.parse` is fine for *reading* a value; any *edit* of a file
holding escaped text must treat it as plain ASCII text (string `.replace` on
the escape sequences), and any re-emission of decoded values must go through
`extract-existing.cjs`-style manual assembly, never `JSON.stringify`.

## Why the translation model is sonnet, not haiku

A 2026-07-16 test run with `model: "haiku"` produced translations that passed
every mechanical check but contained single-letter substitutions *inside the
Armenian range*, yielding non-words: U+057B replaced by U+056B (turning the
verb for "delete" into a non-word) and U+057C replaced by U+0580. The
validator is blind to these by construction — every codepoint is valid
Armenian. Defenses are: a stronger translation model, terminology grounding
against existing `hy.json` values (both in `translator-instructions.md`), and
Step 4 meaning verification. The token savings from haiku were also illusory:
its runs required retry rounds that cost more than the model swap saved.

## Validation rule reference

Any character that is **not a letter** (`\p{L}` in any script — digits,
punctuation, symbols, whitespace, `#`, `+`, `%`, newlines, etc.) is always
accepted, no whitelist needed. Armenian letters (U+0531-U+058F main,
U+FB13-U+FB17 supplement) are accepted. Any **other-script letter** (Latin,
Cyrillic, ...) is rejected — that is the lookalike-substitution signal the
validator exists to catch. i18n template variables (`{varName}`) and
backtick-wrapped literal spans are stripped before validation; backticks are
removed from the value actually written to the locale file. Use backticks only
for intentional foreign-letter content; symbols and digits never need them.
## Armenian Unicode Reference (Lookalike Characters)

The most common substitution errors — characters that look identical to Armenian but are Latin or Cyrillic:

| Armenian | U+   | Looks like               |
|----------|------|--------------------------|
| ա        | 0561 | Latin `a` / Cyrillic `а` |
| կ        | 056F | Latin `k`                |
| լ        | 056C | Latin `l`                |
| ե        | 0565 | Latin `e`                |
| ն        | 0576 | Latin `n`                |
| վ        | 057E | Latin `v`                |
| ո        | 0578 | Latin `o` / Cyrillic `о` |
| ր        | 0580 | Cyrillic `р`             |
| գ        | 0563 | Cyrillic `г`             |
| խ        | 056D | Cyrillic `х`             |
