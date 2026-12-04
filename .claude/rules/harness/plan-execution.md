<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Plan execution

How to carry out a plan from `superpowers:writing-plans`, whatever it is for: a feature, the fixes of an audit. A sentence marked with a module (such as "With `vitest`") applies only when that module is in the harness modules listed in `.claude/rules/harness/harness.md`.

Do not ask how to carry out the plan; choose:

- **Default:** do every task yourself in this session (`superpowers:executing-plans`).
- **Plan long enough that its later tasks would run on a compacted conversation, or a risky change that needs a review after each task:** use `superpowers:subagent-driven-development`: one subagent per task, in order, with a review after each. Skip its worktree setup and its finishing step: work where the feature already is (`main`, or the worktree the `feature-workflow` rule set up), and finish as that rule says. A long plan alone is no reason for a worktree; each implementer commits only its own files.

## No stops between plans

`superpowers:writing-plans` ends by asking the user to review the plan and pick a method; this rule overrides that. After a plan is saved, do not ask for review or confirmation: go on. With several plans, write them all first, put only the real forks (an irreversible or paid step, publishing or deleting on a platform, files with changes you did not make, a new dependency) into one `AskUserQuestion`, then run every plan and report once at the end. `superpowers:subagent-driven-development` already runs its tasks without stops and settles doubts by `Ruling:` entries in its ledger; do not repeat that.

## Speed

- Run each plan in a fresh session (`/clear` first); its ledger carries the state. How to execute (review policy, models, order, parallel plans) is settled by this rule: never ask about it.
- Before Task 1, as pre-flight rulings, fold every docs-only or closing task into the task before it, and do a task that is only a `git status` or grep check yourself.
- Plans that touch disjoint files can run at the same time, each in its own worktree (offer it in the one `AskUserQuestion` before the plans; at most three at once). Plans where one consumes what another produces run in order. Merge them to `main` one by one, as `feature-workflow` says.
- With `superpowers:subagent-driven-development`, this overrides its "Never skip the task review": a task gets a task review only when it writes to an outside service (a hosted database, file storage, a platform's API), makes a paid call, changes a hook or guard, or changes behaviour (splits or rewrites logic). A task that only moves code, renames paths or edits docs gets none when its checks are green; ledger it as `Task <N>: complete (commits <a7>..<b7>, no task review: <reason>)`. The final review covers it.
- After a fix round, skip the re-review when every finding is either a check that now passes or has a test that failed before the fix and passes after; ledger which. Otherwise re-review as the skill says.
- Models: implementers and task reviewers `sonnet`, the final review `opus`; `haiku` only where the plan gives the complete code or the fix is one line in one file.
- Implementers run the checks of the files they touched (as the Subagents section says) before reporting DONE and fix what they print.
- A plan where no task needs a task review by the list above: carry it out yourself (`superpowers:executing-plans`).

## Subagents

Subagents that implement a task do not run `npm run check`; the Stop hook does. With `vitest` or `pytest`, they run only the unit tests of the files they touch (`npx vitest run <files>` or `uv run pytest <files>`). With `dupes`, they run `npm run dupes` before committing, and with `knip`, `npm run knip`: these find duplicates and unused exports across files, which a review of one task misses. With `playwright`, the subagent on the end-to-end task runs only its spec files, never `npm run verify`, which runs once after the last task.
