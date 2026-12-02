---
name: claude-armenian-locale
description: Use in Claude Code with an active Anthropic Claude model when adding or updating translations in the project's Armenian locale file (`hy.json`). The workflow protects against observed Armenian character corruption.
---

## When to Use

Before following this workflow, confirm that the current client is Claude Code and that its active model is Anthropic Claude. In all other cases, including explicit invocation with an unknown client or model, follow the project's usual locale workflow.

## Hard Rules

Full reasoning and observed failure cases: `references/rationale.md`. The rules are non-negotiable:

1. Armenian text moves between steps **only as `\uXXXX` escapes inside files** — never through chat text, console output, or retyped tool arguments. Even "verbatim copying" between two tool calls corrupts it.
2. **Never put Armenian content — raw or escaped — into a prompt you generate** (subagent prompts, examples, retry messages). Escaped examples decode into glyphs during prompt generation; this is a reproduced failure, not a theoretical one.
3. Every write to the locale file goes through `scripts/write-translations.cjs`.
4. Never round-trip a file containing `\uXXXX` text through `JSON.parse` → edit → `JSON.stringify` — stringify re-emits non-ASCII as raw glyphs. Edit such files as plain ASCII text (string `.replace` on the escape sequences).
5. Any helper script containing backslash sequences: create it with the **Write tool**, run it with Bash. Never inline via `node -e`/heredoc — the Bash tool collapses `\\`.

## Step 0 — Locate the locale files

Use the absolute directory containing this `SKILL.md` as `SKILLDIR`. Set it in each shell call that uses it.

The locale path is never assumed. Both scripts resolve it as: explicit argument → `$ARMENIAN_LOCALE_FILE` → search of the working tree for `hy.json` (`node_modules`, `dist` and friends skipped; zero or several matches is an error, never a guess). So the usual case needs no path at all.

**If the project's CLAUDE.md (or any other project instruction) already names the locale files — use those paths and skip the rest of this step.** Pass them as the explicit argument in Steps 1b/2 and into the Step 1 prompt. No discovery runs, and a monorepo with several `hy.json` files stops being ambiguous.

Otherwise run this once per task — Step 1 has to put the paths into the subagent prompt:

```bash
node "$SKILLDIR/scripts/locale-path.cjs"                     # -> Armenian locale, e.g. src/locales/hy.json
node "$SKILLDIR/scripts/locale-path.cjs" --basename ru.json  # -> source-language locale (for terminology)
```

If discovery reports several candidates (monorepo), pick the right one and pass it explicitly everywhere below — and suggest pinning it in the project's `CLAUDE.md` (`- Armenian locale file: <path>`) or in `ARMENIAN_LOCALE_FILE`, so the next task skips this step.

## Step 1 — Translate via subagent (batch all phrases)

Output file: an absolute path in the session scratchpad directory if one is available, otherwise `./armenian-translations.json` (gitignored).

```
Agent({
  model: "sonnet", // NOT haiku: haiku produced within-Armenian lookalike substitutions
                   // (valid codepoints, non-words) that pass all mechanical validation.
  prompt: `Read <ABSOLUTE_SKILL_DIR>/references/translator-instructions.md and follow it exactly.

Validation script: <ABSOLUTE_SKILL_DIR>/scripts/write-translations.cjs

Armenian locale file: <HY_PATH_FROM_STEP_0>
Source-language locale file: <SOURCE_PATH_FROM_STEP_0>
Output file: <ABSOLUTE_OUTPUT_PATH>

Phrases to translate (source language: Russian):
1. "First phrase"
2. "Second phrase {count}"`
})
```

All formatting rules, the file-production recipe (helper `.cjs` with numeric codepoints — direct Write of escapes is a reproduced failure mode), terminology grounding against the existing locale values, and a mandatory self-check (`write-translations.cjs --check`) live in the instructions file — keep the prompt free of them (Hard Rule 2). Don't read the produced file yourself afterwards "just to check" — pass the path straight to Step 2.

## Step 1b — Reusing an existing translation (no subagent)

When the value already exists elsewhere in the locale file, don't re-translate and don't retype — extract it:

```bash
node "$SKILLDIR/scripts/extract-existing.cjs" armenian-translations.json manage.labWorks.statuses.draft
```

Accepts multiple key paths (numbered 1..N in order) and `--locale <file>` (omit it unless Step 0 was ambiguous). Writes the escaped translations file and prints a mapping skeleton for Step 2 — replace its source paths with the NEW target key paths. Values are never printed.

## Step 1c — Post-processing an existing translations file

To tweak a value after the file exists (e.g. wrap a span in backticks): treat the file as raw ASCII text and splice it with plain string methods (Hard Rules 4–5). Write a small `.cjs` via the Write tool that does `raw.replace('<escape text>', '...')` on the file content, run it, delete it. Console output = confirmation only, never the value.

## Step 2 — Apply with the validation script

```bash
node "$SKILLDIR/scripts/write-translations.cjs" 'armenian-translations.json' '{"1":"manage.labs.columns.key1","2":"manage.labs.columns.key2"}'
```

- **Arg 1**: path to the file from Step 1/1b — a file path, never inline JSON (deliberately unsupported: inlining would retype Armenian content).
- **Arg 2**: JSON mapping, phrase number → dotted key path (ASCII only, inline is fine).
- **Arg 3** (optional): locale file — omit it and Step 0's resolution applies; pass it when discovery was ambiguous. The script prints the file it resolved before writing anything.

Before parsing, the script rejects a file containing literal Armenian glyphs (a post-parse check couldn't tell escapes from glyphs); then rejects any non-Armenian **letter** in decoded values (digits/symbols/punctuation always pass; `{vars}` and backtick spans are stripped, backticks removed from the written value). Nothing is written unless every key passes.

## Step 3 — If exit code 1

- **`contains literal Armenian characters`** — the file wasn't produced programmatically. Redo Step 1/1b; the cheapest retry is `SendMessage` to the same subagent ("re-read the instructions file and rewrite the output file"). Never hand-edit the file to silence this.
- **`<key> BAD — non-Armenian letters found`** — a lookalike escape (Cyrillic/Latin codepoint). Retry the subagent, or fix the escape in the file (Step 1c) using the lookalike table in `references/rationale.md`. If the letter is an intentional foreign word (e.g. `Python`), wrap the span in backticks instead.

## Step 4 — Verify meaning (mandatory for newly translated words)

The validator **cannot** catch a wrong-but-valid Armenian codepoint (confirmed: single-letter substitutions producing non-words passed cleanly). After Step 2:

- If the same word exists elsewhere in the locale file — diff programmatically: `node` script comparing the two values with `===` (never eyeball glyphs).
- For genuinely new words — optional but recommended: ask a fresh subagent to Read the written keys in the locale file (give it the path) and reply with a **Russian back-translation only** (its reply contains no Armenian, so it's safe to read), then compare meaning against the source phrases.

## Cleanup

After a successful Step 2, delete the translations file and any temporary helper scripts. `armenian-translations.json` is in `.gitignore` as a safety net.
