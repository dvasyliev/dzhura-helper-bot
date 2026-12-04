<!-- Written by the codebase-harness plugin. Change it with /codebase-harness:setup; edits here are merged on update. -->

# Hooks

Claude Code hooks come from the codebase-harness plugin (its `hooks/hooks.json`), not from files in the project; each does nothing unless the project has `.claude/harness.json`. A red result blocks you until it is fixed. A project that still registers its own copy of a hook in `.claude/settings.json` (an edited copy, say) runs that one, and the plugin's hook stays off for it.

- `session-start.sh` (session start, resume or clear): reports whether dependencies are installed, whether a dev server already runs, and how many files are uncommitted.
- `guard.sh` (before reading, editing, searching or running a command): blocks force push, skipping git hooks (`--no-verify`, `SKIP_VERIFY`) and every secret env file (`.env`, `.env.local`, `.env.production`, ...); only a file whose name ends in `.example` stays open. It sees only a command's text, so a command that names such a file is blocked, except in prose: the text of `-m`, `--message`, `--title`, `--body` and a heredoc no shell or interpreter reads.
- `format-lint-file.sh` (after every edit): the `fileChecks` in `.claude/harness.json` (format, lint) on the edited file (a file check limited to `paths`, such as `desktop/`, runs only on files under them); a `CLAUDE.md` or rule over 200 lines is to be split.
- `node-version.sh` (sourced by the hooks and `check-all.sh`): puts the Node version of `.nvmrc` (else `.node-version`) first on PATH when the node on PATH is another one and nvm or fnm has it installed, so the checks run on the project's Node.
- `check-all.sh` (end of every turn): the `checks` in `.claude/harness.json`, the unit tests only for the changed code; skipped when only `.md` files changed or the same code already passed. It blocks once for each new set of failing checks; the same set on the next turn only warns. The `check` script, or `.claude/hooks/check-all.sh --force`, runs them all in full; the project keeps `check-all.sh` and `node-version.sh` for that and for CI, where the plugin is not there.
- `context-size.sh` (before every message, only with the `context-size` module): warns once the session is over 200K tokens.
- In a Claude worktree (`.claude/worktrees/<name>/`), both of the last two run in that worktree, not in the main checkout.

Git hooks in `.githooks/`, from the installed modules: secrets and staged code before a commit, the commit message, all unit and end-to-end tests before a push, the package install after a pull. The harness and `npm install` turn them on, unless the project runs its git hooks from elsewhere (husky).
