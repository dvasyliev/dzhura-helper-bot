<!-- Written by the codebase-harness plugin from .claude/harness.json. Change it with /codebase-harness:setup; it is rewritten on update. -->

# Harness

Harness modules: core, electron-app, tsc, electron-tsc, basedpyright, prettier, feature-workflow, editor, oxlint, electron-oxlint, ruff, file-size, knip, dependency-cruiser, vulture, deptry, dupes, env-sync, vitest, electron-vitest, pytest, commitlint, pre-commit, sync-deps, react-practices, node-practices, python-practices, context7, libraries. Specs and plans are written in English.

## Commands

```bash
npm run check           # all checks at once, as the Stop hook runs them
npm run app:dev         # the desktop app in dev mode (remote debugging on port 9333)
npm run app:build       # the desktop app build
npm run app:dist        # the desktop app installer for this platform, in desktop/dist/
npm run typecheck       # TypeScript; never `tsc --noEmit`
uv run basedpyright  # Python types (basedpyright)
npm run format          # Prettier, whole repo
npm run format:check    # Prettier check only
npm run format:file     # Prettier on one file (used by the edit hook)
npm run lint            # oxlint, no warnings allowed; nested .oxlintrc.json files are not read
npm run lint:file       # oxlint on one file (used by the edit hook)
uv run ruff check .  # Ruff lint
uv run ruff format --check .  # Ruff format check only
uv run ruff format  # Ruff format on one file (used by the edit hook)
uv run ruff check --fix --force-exclude  # Ruff lint with fixes on one file (used by the edit hook)
bash .claude/checks/file-size.sh src  # fails for a .py file over 500 lines
npm run knip            # unused files, exports and dependencies
npm run deps            # import boundaries between units and shared code (dependency-cruiser)
npm run deps:baseline   # records today's boundary violations, so only new ones fail
uv run vulture src --min-confidence 80  # unused Python code (vulture)
uv run deptry . --experimental-namespace-package  # unused, missing and transitive Python dependencies (deptry); a folder without __init__.py counts as the project's own package
npm run dupes           # duplicated code (jscpd)
npm run env-sync        # the same variables in .env.example, the local env file and the code
npm run test            # all unit tests (Vitest); `npx vitest run <file>` for one
npm run test:changed    # only the unit tests the uncommitted changes affect; the Stop hook runs it
uv run pytest || [ $? -eq 5 ]  # all Python tests (pytest); green with none yet (exit 5, no tests collected)
uv run pytest --testmon || [ $? -eq 5 ]  # only the tests the code changed since its last run affects (pytest-testmon); the Stop hook runs it
npm run prepare         # turns on the git hooks in .githooks/ (the install runs it)
npm run -w desktop dev  # desktop app in dev mode, remote debugging on port 9333; first fetches the Electron binary if missing
npm run -w desktop build  # desktop app build into out/
npm run -w desktop dist  # desktop app build, then its installer for this platform in dist/
npm run -w desktop typecheck  # desktop TypeScript; never `tsc --noEmit`
npm run -w desktop lint  # desktop oxlint, no warnings allowed
npm run -w desktop lint:file  # desktop oxlint on one file (used by the edit hook)
npm run -w desktop test  # desktop unit tests (Vitest); `npx vitest run <file>` in desktop/ for one
npm run -w desktop test:changed  # only the desktop unit tests the uncommitted changes affect; the Stop hook runs it
```
