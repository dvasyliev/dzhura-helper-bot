# Hooks

Claude Code hooks in `.claude/hooks/`, set in `.claude/settings.json`. A red result blocks you until it is fixed.

- `session-start.sh` (session start, resume or clear): reports whether dependencies are installed, whether a dev server already runs, and how many files are uncommitted.
- `guard.sh` (before reading, editing, searching or running a command): blocks force push, skipping git hooks (`--no-verify`, `SKIP_VERIFY`) and every secret env file (`.env`, `.env.local`, `.env.production`, ...); only a file whose name ends in `.example` stays open. It sees only a command's text, so a command that names such a file is blocked, except in prose: the text of `-m`, `--message`, `--title`, `--body` and a heredoc no shell or interpreter reads.
- `format-lint-file.sh` (after every edit): the `fileChecks` in `.claude/harness.json` (format, lint) on the edited file (a file check limited to `paths`, such as `desktop/`, runs only on files under them); a `CLAUDE.md` or rule over 200 lines is to be split.
- `node-version.sh` (sourced by the three hooks here): puts the Node version of `.nvmrc` (else `.node-version`) first on PATH when the node on PATH is another one and nvm or fnm has it installed, so the checks run on the project's Node.
- `check-all.sh` (end of every turn): the `checks` in `.claude/harness.json`; skipped when only `.md` files changed or the same code already passed. The `check` script, or `.claude/hooks/check-all.sh --force`, runs them all.
- In a Claude worktree (`.claude/worktrees/<name>/`), both of the last two run in that worktree, not in the main checkout.

Git hooks in `.githooks/`, from the installed modules: secrets and staged code before a commit, the commit message, the end-to-end tests before a push, the package install after a pull. The harness and `npm install` turn them on, unless the project runs its git hooks from elsewhere (husky).
