# Scoped development workflow

## Goal and scope

Apply the development workflow to changes to project artifacts, without
interrupting unrelated questions, research, or personal tasks. Preserve the
existing review and manual verification process when it is applicable.

## Assumptions

- Changes to software code, software configuration, and technical software
  project documentation count as development work; reading or discussing them
  alone does not. Personal spreadsheets, presentations, and other
  non-development project artifacts are outside this workflow.
- The process is for the user and their coding agents. No additional runtime,
  network access, personal data, or availability requirements are introduced.
- Source files in this repository remain authoritative; generated agent files
  are updated through the existing apply mechanism.

## Design

- Keep a short global dispatcher in `instructions/10-workflow.md`: use the
  development workflow skill when implementing project changes, and skip it
  for tasks outside that scope. An explicit user request can invoke a skill.
- Move the existing development stages and their conditions into a new
  `development-workflow` skill. Preserve existing small-change exceptions,
  review triggers, comment rules, and no-auto-commit rule. Describe how to
  apply them proportionately; do not introduce additional mandatory stages.
- Automatically invoke `finish-task` only when the user explicitly or
  unambiguously confirms manual verification of the specific development
  handover still awaiting verification. Once its finish stage is completed,
  consume that handover. A general confirmation, a different task, or a stale
  completed handover does not trigger it. Explicit `/finish-task` remains
  available.
- Align the `finish-task` frontmatter and body with that trigger so skill
  discovery does not independently match unrelated confirmations.
- Preserve the manual-check handover and finish process for applicable
  development tasks. Do not change the contents of finish-task's optional
  steps or its branch and commit suggestions in this change.

## Decisions and alternatives

- Use a global dispatcher and a skill: a condition alone would still load the
  entire workflow for unrelated tasks; moving everything to a skill without a
  dispatcher risks missing applicable development work.
- Use a prior manual-check handover as the automatic finish trigger: a generic
  confirmation is ambiguous, while explicitly invoking the skill remains an
  escape hatch.
- Treat project documentation changes as development work: they are project
  artifacts, while a purely informational conversation is not.

## Validation and risks

Check the dispatcher, skill descriptions, and finish trigger against small and
large development changes, documentation edits, informational conversations,
personal spreadsheets and presentations, explicit invocation, unrelated
confirmations, and confirmations after a finish stage is complete. Run
relevant repository checks without applying generated files.
Agent skill selection is probabilistic, so wording and examples reduce but
cannot eliminate misclassification. Keep the dispatcher explicit and concise.
