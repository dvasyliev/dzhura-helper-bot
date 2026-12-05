# Setting up Dzhura from scratch

What to install and configure so the bot runs on a new Mac. Voicing and karaoke run locally: you need a Mac with Apple Silicon (M1 or newer), a Telegram account and about 10 GB free (~1 GB of core Python libraries plus each feature's own, up to ~6 GB of models, room for books and videos in `data/`).

## Requirements

Install only the rows for the features you want. The models download by themselves on first use, so each feature's first job takes longer. The bot checks the programs at start, marks a feature that lacks one with ⚠️ in its menu and says what to install when you open it. Plain `uv sync` removes the extras you leave out, which is why the commands here use `--inexact`: it only adds. The audio summary needs `summary` and `audiobook`.

| Feature | Python libraries | Programs | Accounts | Models |
|---|---|---|---|---|
| Every feature | core (`npm run setup`) | Homebrew, Node 24, uv | a Telegram bot ([step 3](#3-telegram-bot)) | none |
| 🎧 Audiobook | `uv sync --inexact --extra audiobook` | Claude Code (optional, spells numbers in the right case) | none | stress ~450 MB, voices ~700 MB |
| 🌐 Book translation | `uv sync --inexact --extra translate` | pandoc, Claude Code | a Claude subscription | none |
| 📘 PDF → EPUB | `uv sync --inexact --extra pdf` | pandoc | none | none |
| 🎤 Karaoke | `uv sync --inexact --extra karaoke` | ffmpeg with libass | Google Cloud, only for the [YouTube upload](docs/youtube-upload.md) | ~3.6 GB |
| 📝 YouTube summary | `uv sync --inexact --extra summary` | ffmpeg (any build), Claude Code | a Claude subscription | Whisper ~1.5 GB, voices ~700 MB |

## Auto install with an AI agent

Sign in to [web.telegram.org](https://web.telegram.org) in the browser, open the project in Claude Code and paste:

```text
Install and run this Telegram bot (Dzhura) on my Mac by following SETUP.md. Talk to me in plain words, no jargon.

1. Ask me which features I want (see Requirements); install only what they need.
2. Check the Mac: Apple Silicon (`uname -m` prints arm64) and about 10 GB free. If not, stop and tell me why.
3. Do the Manual install steps in order, run each step's check before the next, and run long commands (`brew bundle`, `npm run setup`) in the background.
4. Help me create the Telegram bot (step 3) in the browser, where I'm signed in; I type passwords and codes myself.
5. You can't open the env file; give me the exact lines to paste.
6. Start the bot (`npm start`, in the background) and walk me through step 4. If a feature has ⚠️, install what the bot names and restart.
7. Leave the Optional parts alone unless I ask.

If something fails, show me the exact error and fix it. Don't change the project's code or commit anything; if there's no way around it, ask me first. At the end, tell me briefly: what works, what was skipped and why, how to stop the bot (Ctrl+C) and how to start it again (`npm start`).
```

## Manual install

### 1. Programs

Install [Homebrew](https://brew.sh) if you don't have it, then, from the project folder (step 2):

```bash
brew bundle
```

The [Brewfile](Brewfile) installs Node 24, `uv` (the Python package manager), pandoc, ffmpeg with libass and Claude Code. ffmpeg is built on your Mac (10–30 minutes, again on each `brew upgrade` that updates it); the plain `brew install ffmpeg` lacks libass, the library that draws the lyrics, so karaoke needs this build.

Checks: `node -v` shows 24; `ffmpeg -hide_banner -filters | grep -w ass` prints a line. Then run `claude` once and sign in with your Claude subscription; the bot calls `claude -p` with that sign-in.

### 2. Code

```bash
git clone https://github.com/dvasyliev/dzhura-helper-bot.git
cd dzhura-helper-bot
# do step 1 first, then:
npm run setup
uv sync --inexact --extra audiobook   # repeat for each extra you want
```

`npm run setup` installs the Node packages (`npm install`, which also turns on the git hooks), Python 3.12 with the core libraries in `.venv` (`uv sync --inexact`, about 1 GB; it never removes extras you installed) and creates `.env` from `.env.example`. Run it again any time; it keeps your `.env`. `.env` holds your secrets: it is not in git; don't share it. The second command adds the extras from the Requirements table.

### 3. Telegram bot

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, enter a name (for example `Dzhura`) and a username in Latin letters ending in `bot`. BotFather sends a token like `1234567890:AA...`. The username can't be changed later; name, description and picture can (`/setname`, `/setdescription`, `/setuserpic`).
2. Open [@userinfobot](https://t.me/userinfobot) and send it anything. It replies `Id: 123456789`. The bot answers only this ID. You can skip this step: leave the owner empty and the bot makes a one-time code instead (see below).
3. With [the Mac app](#the-mac-app) you need no `.env` for this: the app keeps the token and shows the code. Without the app, put them into `.env` (the bot won't start without the token):

```env
TELEGRAM_BOT_TOKEN=1234567890:AA...
TELEGRAM_OWNER_ID=123456789
```

Without `TELEGRAM_OWNER_ID` (and no owner saved before), the bot prints `Open your bot and send: /start <code>` when it starts. Send exactly that to your bot in a private chat: the one who sends it becomes the owner, saved in `data/owner.json`, and the bot never asks again. Anyone else gets no answer; after 5 wrong tries the code is replaced and printed again. A `TELEGRAM_BOT_TOKEN` in `.env` wins over the app's token.

### 4. Run and check

```bash
npm start
```

It keeps the Mac awake while it runs; stop it with `Ctrl+C`. It first stops a bot already running from this folder, so it also restarts the bot.

Check in Telegram: `/start` shows the menu (a feature marked ⚠️ lacks a program or Python library: open it to see which); send a Ukrainian or English EPUB (the bot shows an estimate and voice buttons); send a YouTube music clip link (karaoke and vocals versions); send any other YouTube link (a summary).

### 5. Updating

```bash
git pull
npm start
```

The git hooks install new Node and Python packages by themselves after the pull (`npm install`, `uv sync --inexact`, which keeps the extras you have). If the [Brewfile](Brewfile) changed, run `brew bundle` again. A feature marked ⚠️ in the menu after an update needs a new library or program: open it, and the bot says which command to run. With the Mac app built as a DMG, build it again (`npm run app:dist`).

## Optional

- [YouTube upload for karaoke](docs/youtube-upload.md): karaoke goes to your channel as unlisted videos instead of files in Telegram.
- [Bunny Stream](docs/bunny-stream.md): bunny.net hosts each karaoke video and the bot posts a link instead of the file. Needs a Video Library ID and an API key (`BUNNY_STREAM_LIBRARY_ID`, `BUNNY_STREAM_API_KEY`); the account key `BUNNY_API_KEY` is optional and adds a page of all karaoke. Works with or without YouTube; with both, videos go to both.
- [Library group](docs/library-group.md): everything the bot makes goes to a Telegram group with a topic per book.
- [The Mac app](#the-mac-app): the bot's chats in Telegram, in a window.
- [Files over 20 MB](#files-over-20-mb-the-local-bot-api-server): `npm start -- --local`.

### The Mac app

A window with Telegram inside, limited to the bot's chat and the library topics ([how it works](docs/how-it-works.md#the-mac-app)). It starts the bot itself, so do not run `npm start` at the same time.

- `npm run app:dev` runs it; `npm run app:dist` builds a DMG in `desktop/dist/` (not signed by Apple: the first time right-click it and choose Open).
- On first launch pick the project folder. If the bot finds no token (none in `.env`), the sidebar asks for it: paste the one from @BotFather. It is stored encrypted in the macOS Keychain through Electron `safeStorage` (the app is unsigned, so macOS may ask to allow Keychain access after an update), and a token in `.env` still wins. Until you are the bot's owner, the sidebar shows the code to send it (`/start <code>`). Then log in to Telegram with the QR code (Settings → Devices → Link Desktop Device), with the account that owns the bot.
- The tray menu's "Local Bot API server" switch is the same as `npm start -- --local`.

### Files over 20 MB: the local Bot API server

Telegram lets a bot download only 20 MB from its cloud. `npm start -- --local` runs a [Bot API server](https://github.com/tdlib/telegram-bot-api) on the Mac, which takes any size.

1. On [my.telegram.org](https://my.telegram.org) → API development tools, create an app; put its `api_id` and `api_hash` into `.env` as `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`.
2. `npm start -- --local`. The first time it builds the server (10–20 minutes, into `data/bot-api-bin/`) and logs the bot out of the cloud.
3. `npm start` without the flag brings the bot back; Telegram allows that only 10 minutes after it left, so the bot may wait.

The server listens on `127.0.0.1` only and runs in a macOS sandbox: it can write only `data/bot-api/`.

## Reference

### Voices

The buttons come from [voices.json](src/lib/tts/voices.json), grouped by language: each voice has `id`, `name` (the audio folder), `gender` and `provider` (`holos` for Ukrainian, `kokoro` for English). Every voice of the book's language becomes a button, so keep one woman and one man per language. Kokoro's other voices are in its [voice list](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) (`a` American, `b` British). To hear them: `npm run sample -- "<Author> - <Title>" 150` makes an mp3 of the first 150 words of a book from `data/books/` in each voice, in `data/voice-samples/<language>/`.

### When YouTube downloads stop working

`yt-dlp` breaks when YouTube changes something. Update it: `uv lock --upgrade-package yt-dlp --upgrade-package yt-dlp-ejs && uv sync --inexact`

### Full `.env`

```env
# Telegram (optional with the Mac app)
TELEGRAM_BOT_TOKEN=
TELEGRAM_OWNER_ID=
# Only for `npm start -- --local`, files over 20 MB (my.telegram.org → API development tools)
TELEGRAM_API_ID=
TELEGRAM_API_HASH=

# YouTube upload for karaoke (optional, docs/youtube-upload.md)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
YOUTUBE_PLAYLIST_ID=

# Bunny Stream upload for karaoke (optional, docs/bunny-stream.md)
BUNNY_STREAM_LIBRARY_ID=
BUNNY_STREAM_API_KEY=
BUNNY_API_KEY=

# Who sings each line of a karaoke duet (optional; https://genius.com/api-clients → Generate Access Token)
GENIUS_CLIENT_ACCESS_TOKEN=

# Gemini hears where disputed karaoke words start, for `npm run karaoke:judge-probe` (optional; https://aistudio.google.com/apikey)
GEMINI_API_KEY=
```

### Where things live

`data/` in the project holds books, audio, karaoke, summaries and the state files; `.venv/` the Python libraries; `~/.cache/huggingface/hub`, `~/.cache/accentuk` and `~/.cache/audiobook-bot/` the voice, Whisper, stress and Wiktionary data. Developers: `uv sync --all-extras` (needed for the tests and type checks).
