---
name: finish-task
description: Finish a development task after the user explicitly or unambiguously confirms manual verification of its specific pending handover, or when the user explicitly invokes /finish-task. Includes optional ADR, plan cleanup, and handoff, followed by a local refactoring review.
---

# Finish task

Automatically use this skill only after confirmation of manual verification
of the specific development task previously handed over and still awaiting
verification. Once its finish stage is complete, that handover is consumed.
Unrelated confirmations do not trigger it. An explicit invocation always works.

Run all steps in order. Step 3.0 collects confirmations for the optional
steps. Suggest a branch name and commit title before the final Boy Scout review.

## 3.0 Ask once, with recommendations
Decide first, then ask. For each applicable item form a verdict — do it
or skip — and state the reason from this task's diff in one line. The form
confirms your judgment; it does not replace it.

Start with one multi-select question (checkbox form). Use the agent's
multi-select question tool when it has one (`question` with multiple
selection in OpenCode); otherwise send a plain checklist in chat and treat
my reply as the selection.

Include an item when the choice is real for this task: ADR — when the
change contains a candidate architectural decision (3.1); plan cleanup —
when a plan or design doc exists (3.2); handoff — always. Omit an item only
when it plainly cannot apply (e.g. no design doc at all). Add a "nothing
needed" option so I can skip everything at once.

State the verdicts in one line before the form — recommended items first,
each with its reason — and keep option labels short, marking recommended
ones "(Recommended)":
`Recommend: ADR — yes (new HTTP dependency), cleanup — no (plan holds
constraints found nowhere else), handoff — yes.`
`[ ] ADR (Recommended)  [ ] Plan cleanup  [ ] Handoff summary (Recommended)  [ ] Nothing needed`

A verdict of skip does not remove the item: the decision is mine to
override. If you have no basis for a verdict, say so instead of guessing.

If I answer "as you recommend", act on your verdicts without asking again.
A checked item is the confirmation for its step; unchecked items are
skipped silently.

## 3.1 ADR
Recommend an ADR when the change contains an architectural decision: new
dependency, new pattern or convention, data model or contract change,
cross-cutting concern, a choice between real alternatives that someone
will later ask "why?" about. Otherwise recommend skipping; leave it out of
the form only when there is no candidate decision at all.
If checked, use the `architecture-decision-records` skill.
- Keep it short: context, decision, alternatives considered (1 line each),
  consequences. No restating the implementation.

## 3.2 Plan / design doc cleanup
Offer the item only if the task has a plan or design doc, and recommend
either cleanup or keeping it, with a one-line reason.
If checked, extract and delete: move what is still useful (constraints,
non-obvious behavior, decisions not covered by ADR) into existing docs,
then delete the plan. Do all of it in the same turn and list what was
moved and where in the report. Ask before deleting only when the
destination is ambiguous or the plan holds something that fits nowhere.

## 3.3 Handoff summary
If checked in 3.0, output both sections in chat, in the language of the
conversation. If I asked for only one part in the form, output only that.

**For the analyst — additions to the specification.**
Assume the spec contains only my initial prompt. List everything defined
beyond it: behavior rules, edge cases, error/empty states, validation,
constraints, explicit non-goals. Phrase as spec statements, not as
implementation details. No code, no file names.
If nothing beyond the prompt was defined, write one line saying so.

**For the QA — what changed.**
5–10 lines max: what changed from the user's perspective, where to find
it, what to check, adjacent areas with regression risk.

## 3.4 Branch and commit suggestions
Suggest a Git branch name and a short commit title that describe
the completed task, even if all optional steps were skipped. Write the commit
title in English and follow the project's commit format.

## 3.5 Boy Scout review
Once the task and all selected finish steps are complete, use the completed
task's diff to identify changed code. Review those modules and their immediate
neighbors, such as direct callers or adjacent tests. The main agent or a
read-only subagent can do the review. Skip it when the task changed no code.

Close the report with up to three concrete, behavior-preserving refactoring
ideas. For each, name the file or symbol, the proposed change, and the specific
maintenance benefit. Favor small improvements that fit the code you just
worked in, such as removing duplication or simplifying a tangled branch. If the
review finds no worthwhile ideas, say so briefly. Keep the review advisory and
leave implementation for a separate task.

## Checklist before ending the turn
- [ ] 3.0 asked once, each item with a verdict and a one-line reason
- [ ] every checked item done, unchecked skipped
- [ ] branch name and short English commit title suggested
- [ ] Boy Scout review reported if the task changed code
