# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A personal Telegram bot (grammY, TypeScript on Node via `tsx`) that answers only its owner and runs on an Apple Silicon Mac. Features: voicing a Ukrainian EPUB into an audiobook (HolosTTS, local) and making karaoke videos from a YouTube link (vocal separation, lyrics, word alignment, ffmpeg subtitles). The heavy work is in Python (uv, `pyproject.toml` at the root); the bot calls it as a subprocess.

## Architecture

- Each feature is a folder in `src/features/<feature>/` with its own message and button handlers; the menu has three items, 📚 Books, 🎤 Karaoke and 📝 Summary, each opening one or more features (`MENU` in `src/features/index.ts`).
- `src/lib/book/` is shared code, not a feature: code that reads books (EPUB, PDF, `book.md`), shared by the book features (audiobook, translate). Shared code goes in `src/lib/<topic>/` and the features import it.
- `src/lib/library/` mirrors `data/` into a Telegram forum group (a topic per book, one for karaoke); features call its sync instead of sending result files. `auto.ts` and `watch.ts` keep it up to date by themselves: a quiet sync at start and a watcher per `data/` folder. Its `/publish` command is the feature `src/features/library/`. State is in `data/library.json`.
- Heavy jobs run one at a time through `src/lib/jobs/jobs.ts`.
- `src/lib/state/` keeps the steps that wait for the owner's answer (book picking, found books, the audiobook voice, the karaoke link) in `data/pending.json`, so they survive a restart.
- A karaoke video is checked twice: `verify.py` measures the words and the video, and after the render `storyboard.py` cuts sheets that Claude reviews with `src/features/karaoke/review.md`. The checks are listed in `docs/karaoke-checks.md`; a karaoke complaint starts with the `karaoke-review` skill. `npm run karaoke:check-all` replays the timing rounds on every cached song and `--compare`s a saved run. Each reported mistake is a test on a song snapshot (`karaoke/snapshot.py` cuts 20–30 s of what the models saw, no sound, into `tests/karaoke/fixtures/songs/`; the tests are `tests/karaoke/test_songs.py`).
- `src/lib/bot-api/` runs the bot on a local Bot API server with `npm start -- --local` (no 20 MB download limit): it builds the server (`scripts/bot-api-build.sh`), starts it in a `sandbox-exec` sandbox on `127.0.0.1`, and moves the bot between the cloud and it (state in `data/bot-api.json`). Needs `TELEGRAM_API_ID` / `TELEGRAM_API_HASH`.
- `src/lib/app-link/` tells the Mac app which chats to show (the bot's id, the library group and its topics), whether a job runs, and the one-time code that binds the owner (`/start <code>`, saved in `data/owner.json`; the token may come from the app as `DZHURA_BOT_TOKEN`). It is on only when `DZHURA_APP=1` (set by the app), over Node's IPC channel.
- `desktop/` is the Mac app (Electron + React, an npm workspace): it runs the bot as a child process on Node 24 and shows Telegram Web A limited to the bot's chat and the library topics, with its own sidebar. It stores the bot token encrypted (`safeStorage`, `desktop/src/main/secrets/`), passes it as `DZHURA_BOT_TOKEN` and shows the owner's pairing code. `npm run app:dev` runs it, `npm run app:dist` builds the DMG.
- Python code is one package, `src/dzhura_helper_bot/`, with a subpackage per unit (`audiobook`, `book`, `karaoke`, `summary`, `translate`, `video`); `uv sync --inexact --extra <feature>` installs a unit's libraries on top of the core ones (extras `audiobook`, `karaoke`, `summary`, `translate`, `pdf`; plain `uv sync` removes the extras left out, so use `--inexact`; developers use `--all-extras`); `src/lib/tools/tools.ts` probes them with `uv run --no-sync`. The TS side starts a script with `runPython("dzhura_helper_bot.<unit>.<script>", ...)` (`src/lib/python/python.ts`), which runs `uv run --quiet python -m <module>` and talks over stdin/stdout. Imports are absolute (`from dzhura_helper_bot.audiobook.uk.prepare import ...`). Python tests are in `tests/<unit>/`, mirroring the package.
- Before saying Telegram can or cannot do something (formatting, buttons, timestamps, limits, what a message type supports), check the Bot API docs (core.telegram.org/bots/api, or Context7); never answer from memory.
- Working data (books, audio, videos) goes to `data/` (git-ignored). Secrets are in `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID`), or the bot token is stored by the Mac app (Keychain).
- A change to what a feature does, how it works, or which modules there are (a feature folder, a `src/lib/<topic>/`, a Python subpackage, a start flag) updates the docs in the same commit: the feature's text in `README.md` (Features), its section and the Structure paragraph in `docs/how-it-works.md`, `SETUP.md` when setup or `.env` changes, and the Architecture list here when the modules change.
- Specs go to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`, plans to `docs/superpowers/plans/YYYY-MM-DD-<feature>.md`. Both are git-ignored: local working notes, not part of the open-source repo.
- Releases happen on `git push`; never raise the version or edit `CHANGELOG.md` by hand. The `pre-push` git hook runs `scripts/release.mjs`: with commits since the last `vX.Y.Z` tag it raises the version in `package.json`, `package-lock.json`, `pyproject.toml` and `uv.lock` (a breaking commit: major, or minor below 1.0; `feat`: minor; anything else: patch), adds the commits to `CHANGELOG.md`, commits `chore(release): vX.Y.Z`, tags it and stops the push. Push again: the tag goes along, and `.github/workflows/release.yml` publishes a GitHub Release with that version's notes, taken from `CHANGELOG.md` on `main` (fix a wrong entry there by hand, then rerun the workflow for its tag).
- The promo video's source is `assets/promo-video/index.html` (HyperFrames); how to edit and render it, and where its skills are: `assets/promo-video/README.md`.

## How to work

- Run long commands (checks, all tests, benchmarks, a push) in the background and keep talking. Never chain a commit or push after a check behind `| tail`: the pipe hides a failure.
- Once the owner agrees to a fix, fix everything the checks find and report once at the end. Ask only about a push, publishing or deleting the owner's data.
- Subagent-driven work: start implementer and fix-wave agents as `sdd-implementer`, reviewers as `sdd-reviewer`, never as `general-purpose` (it starts at 54k tokens, these at 8–20k). One session per feature or plan.
- Karaoke sheets (`storyboard.py`, `src/features/karaoke/review.md`, the `karaoke-review` skill): a subagent looks at the `sheet-0N.jpg` images and answers in text; the main session does not Read them.
- Bash calls: no `cd <repo> &&` prefix (the shell is already in the repo), read files with Read and a line range instead of `cat`/`sed`, use `git status -sb`.
- Fix a broken tool (wrong Node version, a failing hook) where it breaks, without asking.
- Stop processes no longer needed (left from an earlier run, your own helpers) and say so in one line. Never stop the running bot or a job it waits on.
- Never play sound or video in the owner's app or browser while checking: read the code, or mute the page first.
- Install setup tools only with Homebrew, never a `.pkg` or a downloaded binary.
- A fixed karaoke song replaces its copy on Bunny: `npm run karaoke:remake` does it; a song fixed another way: `npm run karaoke:upload -- --again --to bunny "<folder>"`.
- `YOUTUBE_PLAYLIST_ID` is left out of `.env` on purpose: nothing goes to YouTube, and `env-sync` failing on it is expected.
