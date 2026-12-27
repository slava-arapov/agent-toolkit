---
name: development-workflow
description: Apply the development workflow when implementing changes to software code, software configuration, or technical software project documentation. Do not use for discussion alone or non-development artifacts such as personal spreadsheets and presentations.
---

# Development workflow
 
## Inspect existing implementations

Before proposing or implementing a change, even when skipping Stage 1:

- Trace the affected flow. Identify what already works, what is stubbed,
  and what is missing.
- Look for comparable features in sibling modules. Compare behavior,
  contracts, permissions and constraints. Check why they differ before
  adopting a pattern.
- Choose the smallest change that meets the requirements. Preserve working
  behavior and public interfaces unless the change requires modifying them.
- Before extending an internal contract, identify all consumers, including
  tests. Compare migrating them to one contract with maintaining multiple
  forms. Prefer one form when callers can migrate together. Keep the old
  form only for a concrete reason, such as independently deployed callers.
- Tie any new abstraction, permission, state or dependency to a concrete
  requirement or constraint.

## Stage 1 — Design
Before editing implementation files, decide whether this stage applies.
Apply this stage for a new feature or a change to architecture, observable
behavior, or an API contract the code implements or consumes. These criteria
apply even when only one or two files need editing.

Skip for fixes that restore existing behavior without changing the contract,
local edits in 1–2 files that preserve behavior and contracts, or refactoring
without behavior or contract changes.

When this stage applies, inspect the relevant code and contracts, then
invoke `grilling` and `domain-modeling` separately. Use both skills to work
through open design decisions with me. Once we agree on the requirements
and approach, write the design doc in `docs/designs/`.
Describe the current behavior, the proposed observable changes, and the
affected entry points. For navigation, check ordinary clicks, keyboard
activation, new tabs, direct links, and reloads where applicable.

Present the simplest option that meets the agreed requirements. Check whether
an existing entry point or flow can handle the change. If a more complex
option is preferable, explain which requirement justifies any extra state,
branches, or data passed between components or pages. Ask me to confirm that
specific design.
End the turn there. Resume with Stage 1.5 after I confirm the design.
 
## Stage 1.5 — Specification review (conditional)
Run the `reviewer` subagent in `spec` mode on the confirmed design doc if
the change touches any of: public contract (API, props/events of shared
components, URLs, stored data format), security or permissions, data
lifecycle, backward compatibility, several connected scenarios, important
non-functional requirements. Skip for small local changes.
 
## Stage 2 — Implementation
- If Stage 1 applies, start implementation only after I confirm the design doc
  and any required Stage 1.5 review is complete.
- Follow the confirmed design. If implementation reveals a change to an
  existing observable behavior or contract outside the agreed scope, pause
  that part, describe the impact, and get my confirmation before editing it.
- When adding frontend components or styles, check the project's conventions
  for styles and selector scoping.
- When moving an internal module, update its imports and documentation links
  in the same change. Keep a re-export only when a caller must retain the old
  import path for compatibility.
- Before adding a test, identify a plausible regression in the agreed
  behavior and check whether existing tests already catch it. Extend a
  nearby case when it can clearly protect the same scenario.
- No auto-commits.

### Line breaks and spacing

- Separate logical steps with a blank line, especially between validation,
  data preparation, and side effects. Keep closely related lines together.
- Put each statement on its own line. Give conditional and loop bodies
  their own lines, even for a single early return.
- Break up complex conditions, chained calls, and nested expressions at
  logical boundaries, even when they fit within the line length limit.
- Respect the project's formatter and lint rules. Limit formatting changes
  to the code you touch.

### Code comments
- Default: no comment. Add one only when the code cannot show the reason:
  non-obvious "why", workaround for a bug/limitation, hidden constraint.
- One line where possible.
- Never: restating what the code does, section banners, comments that
  reference the task, design doc, or "changed/added for X".
- Docblocks only for exported/public API, and only when types and names
  don't already explain it.
Examples:
```ts
// Bad: restates code
// Filter active users
const active = users.filter(u => u.isActive)
 
// Good: reason not visible in code
// Backend returns 0 for "not graded yet", not null
const isGraded = score !== 0
```
 
## Stage 2.5 — Implementation review
If the approach changed during the task, review the final task diff against
the latest agreed design before handover. Search affected files for names and
entry points from the superseded approach. Check handlers, state, routes,
styles, tests, and docs touched by that approach. If changes are staged,
compare the staged and unstaged diffs for leftover changes.

If a design doc exists for this task, run the `reviewer` subagent in
`implementation` mode before handing the task to me for manual check.
Fix accepted findings before handing it over.
 
## Stage 2.6 — Test review
After resolving implementation findings, make a separate pass in the main
thread. Review all tests added or changed across the whole task, including
earlier iterations and untracked files. Include unchanged tests of behavior
that changed or disappeared. Leave unrelated tests alone. Repeat this pass
after feedback or follow-up edits affecting behavior or tests.

- Check each case against the final contract. Trace the action through
  production code to an assertion that would catch a plausible failure.
  Drop obsolete checks and tests that only confirm their own setup.
  Replace incidental implementation checks with behavior checks where needed.
- Before removing, merging or rewriting a case, identify which remaining
  assertion would catch each regression it still protects against. Keep
  any unique guarantee. Equal outputs or a shared code path do not establish
  duplication. Preserve independent boundaries and failure paths.
- Check for important gaps separately. Cover them with the smallest clear
  set of examples. Run affected tests after cleanup and report any gaps
  or checks you could not run at handover.

## Stage 2.7 — Comment audit
After implementation (and review, if any), capture the task diff against
its base, including staged and unstaged changes and new untracked source
files that belong to the task. Represent those new files as additions
without staging them. Exclude unrelated changes.

If the diff adds or changes code comments, save the diff and copies of the
affected source files at their post-change versions in a fresh scratch
directory readable by the `comment-auditor`. Preserve repository-relative
paths in the source copies and keep the snapshot fixed during the audit.
Pass only the snapshot location and identify its diff and source copies.
Start the auditor without parent conversation history where supported.

Apply verdicts only after a complete audit and after verifying that the
current task diff still matches the snapshot. If it changed, discard the
stale verdicts and audit a fresh snapshot. Apply all "Delete" and "Shorten"
verdicts without asking me, except where you disagree — list those with a
one-line reason in the handover message.
 
## Working with reviewer
- Pass only artifacts: mode, design doc path, diff base — never your own
  reasoning, summaries or expectations.
- Triage every finding: accept (fix) or reject (one-line reason). Small,
  clearly correct fixes you apply yourself.
- Show me all blockers, all rejected findings with reasons, and anything
  uncertain, explained in enough detail for me to decide.
- Spec findings change the design doc first, code second.

## Handing over for manual check
When implementation (and review, if any) is done, end the message with one
line saying the work is ready for manual check and that the finish stage
starts after my confirmation. One line, no extra commentary.
 
## Stage 3 — Finish
Invoke `finish-task` only when I explicitly or unambiguously confirm manual
verification of the specific development task that was handed over and is
still awaiting verification. Once its finish stage is complete, that handover
is consumed. An unrelated confirmation does not trigger it. I can explicitly
invoke `finish-task` at any time.
