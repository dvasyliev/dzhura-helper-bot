# Changelog

## 0.29.0 (2026-12-07)

### Features

- score check-all against an etalon of words checked by ear (88c4258)
- ask Gemini where a disputed word starts, with a probe on known mistakes (ec45378)
- time words by the sung notes and fill them syllable by syllable (bad28f4)
- read who sings a line from Genius's bold and italic marks (afed37f)
- match LRCLIB by words and add onset and LRCLIB marks to the vote (de8f834)
- measure words against the vocal stem (58c23b4)

### Fixes

- end «Комети» where it is sung and start «А» on its onset (bdbdb0f)
- lay each heard hum in order, even past a held word before it (b884614)

### Other

- shorten the feature texts to about 40 words each (c4d8816)
- sdd-implementer and sdd-reviewer on Sonnet, rules for sessions, sheets and Bash calls (69d2aa2)
- snapshot ТЕХНО's late «А» and unlit «змішав» (9408c24)

## 0.28.0 (2026-12-05)

### Features

- take singer labels from the owner's own lyrics first (43e29c2)
- time lines by LRCLIB under any lyrics text (eb81c14)
- colour singers by the lyrics site's part headers (dfeedbf)
- guard songs made from recognised lyrics (a5e317c)
- vote on each word's time (79ca1ea)
- check the fill in the subtitle file (ee601b4)
- check every song in one command (9bd60a9)

### Fixes

- keep the full pass when an LRC window cuts a line off (700ea08)
- end sung sounds with the voice that sings them (a3c2424)
- light a held «Ой» as long as its note is sung (76bfc14)

## 0.27.0 (2026-12-04)

### Features

- fill lines two singers sing together in green (4cdcf51)
- upload remade videos to Bunny (2181a67)

### Fixes

- drop a lyric line's last words where they are not sung (7ef4f43)
- show only lyric lines, name unsung-in-lyrics words in no-text (1bbbe7c)
- light an unheard sung-sound line where its voice begins (2093631)
- start a word where its voice begins, end it where both models do (def4704)
- place sung sounds, join split lines, show chorus repeats as lyrics (b9e450c)
- shrink a long line until it really fits the frame (ed76295)
- lay an unheard repeated line like its heard twin (3e519ba)
- light a vocalise where whisper hears its letter held (04e951b)
- share unheard intro hums between their lines (eaf5268)
- move a line squeezed in before its singing as a whole (f010a35)
- drop whisper's made-up phrases and join hyphen-split words (01fa593)
- detect the song's language over every sung half-minute (32ad7e1)
- move lines a slot late to where Whisper hears them (fcd1a69)
- fit the title card and long lines in the frame (150baa1)
- light an unheard merged letter with its word (77f1ebe)

### Other

- await the watcher start in the missing-folder test (e274892)
- keep agent working rules in CLAUDE.md (5625a2a)
- index the fixtures by what each one broke (024484a)
- explain the two kinds of test data and number the last fixture (04f527b)
- move song-data fixtures to snapshots and number the rest (9a94cbd)
- check reported mistakes on song snapshots (20dacc9)
- install every Python extra so the tests can run (3ae6def)

## 0.26.1 (2026-12-04)

### Other

- add how to update an installed bot (735cf51)

## 0.26.0 (2026-12-04)

### Features

- ask for the bot token on first run and show the owner code (7de3cbf)
- take the token from the app and bind the owner by a one-time code (1da3ea3)
- install a feature's Python libraries only when needed (152a3bf)
- update the library group by itself at start and on file changes (9e72af5)
- keep the book search and karaoke lyrics step across a restart (8a46804)
- keep the pending book and voice across a restart (daa00aa)
- store pending steps in data/pending.json (59d96a4)
- run translation through the job queue (bef29e0)
- one summary file, both audio parts, English on request (ffb357b)
- add summary parts and the old-folder migration (4934756)
- add the one-call summary prompt and file writer (bd2d55c)
- check a sample of the voiced audio against the text (da02a4e)
- warn about long silences in a voiced chapter (60aa1e7)
- send performer and real duration with audiobook tracks (9615006)
- write ID3 tags into the mp3 files (ba9926d)
- cache voiced sentences so /regen and retries re-voice only changes (9532946)
- level loudness over the whole track and pause by punctuation (e24323b)
- ask only the voice and voice the whole book (9da587d)
- spell numbers in the right case with Claude, rules as the fallback (ee44905)
- a card button voices the skipped notes and index (ea2cfeb)
- skip contents, notes, index and sources, strip URLs (04e5dc4)
- report digits, Latin letters and signs the voice would skip (aa76956)
- always make both versions, no version question (12be152)
- let Claude choose between lyrics that differ (41ad92c)
- show ad-libs with no lyrics line from the Whisper transcript (a78eb82)
- move a word both other models put elsewhere (60bbc7f)
- check a line shown after the voice has ended (0babf0c)

### Fixes

- recreate a topic whose old messages cannot be deleted (9007c25)
- treat VITEST as a builtin variable in env-sync (48ea2d4)
- say a job was not started when its extra is missing (a5d53b6)
- hint a missing extra on PDF and YouTube jobs, confirm a token change (f791994)
- keep installed extras on pull and checkout with uv sync --inexact (7f14daa)
- hide the owner code only on paired or a bot restart (b77eb4b)
- use english form text, read the token log per start, send paired (06ab585)
- repeat the pairing code on the app's resend and reject a bad owner id (96d65fb)
- sync a book on info.json, keep background syncs quiet, clean test temp dirs (5d0194e)
- name the book in menu buttons and answer /regen for a gone book (17f2c53)
- keep tests off the real pending file and clear the karaoke lyrics step (16ea2bf)
- stay silent when the YouTube upload is off (c030ebd)
- reply "Send it again" when the saved book is gone (f76f4b5)
- add a stop button to the translation status (0829055)
- hermetic menu test, dedupe missing tools by name (481b74b)
- guard a resent link while its description runs (88029a0)
- free slots on cancel, deliver a switched summary, guard description (28388dc)
- keep audio slots idle on summary-only press, refuse a racing second press (b3a748e)
- ignore "message is not modified" when switching the card's buttons (7233b15)
- nest config files by exact name so VS Code shows the file tree (cc6319a)
- start no more jobs once the bot stops (2e7bbaf)
- no Stop while the sound is checked, a stop then still counts as done (95c3db6)
- show a 9.96 s silence as 10 s, not 10.0 s (fd7143a)
- encode each file to mp3 once (bf7639a)
- keep the exit handler on SIGTERM so uv stops python too (56e2dc4)
- stop running scripts when the bot stops (83dd396)
- keep the sample check from failing a voiced book (183c387)
- keep the silence check from stopping a voicing, cap its warning (f30f19b)
- read the cover once, survive an unreadable one, detect image types (d3c546e)
- make the sentence cache best-effort and keyed by model version (42b1898)
- guard silent tracks, keep sample rate and more closers in master and pauses (be9e1af)
- review fixes for spelling, job buttons, card count and prepare (5472923)
- keep skipped parts as extra tracks and clean notes and URLs (3188584)
- send Claude only the lines with numbers and skip prepared chapters (97616f2)
- keep track numbering and names when skipping back matter (13cc4cd)
- list skipped symbols from the chapter texts on disk (64eac16)
- keep the last short EPUB section, drop footnote numbers, split table cells (2e64e74)
- prepare saved chapter texts again when the preparation changes (1a7a5de)
- a queued or just-pressed karaoke job also blocks a second one (a4d6b67)
- keep initials and abbreviations inside one sentence (0492976)
- the card button shows ⏳ and a second press starts no second job (31746a5)
- skip ad-libs in word timing, pick best rival variant, ignore doubtful ad-libs (11ae722)
- read Roman numerals typed with Cyrillic letters (157acef)
- do not cache a failed lyrics choice (84d7e31)
- stress both words of a range written with a dash (299ae00)

### Other

- wait for the watcher to start before writing (409002c)
- install extras with uv sync --inexact and fix setup notes (d0b6a5f)
- split the Python dependencies into one extra per feature (a1193d5)
- add a Brewfile and Bunny Stream, shorten SETUP.md (3550b16)
- make the karaoke watcher a generic directory watcher (afcda0f)
- three-item menu, drop hint commands and the soon code (bfa8156)
- a stop during the sound check still sends Done (4a457c6)
- list the ; pause, drop a repeated phrase (030a138)
- share the stopped-run setup between the two stop tests (76fc7c8)
- update harness to 3.4.0 (c62f9fa)
- sort the cache imports, name a cache test by what it checks (4ae801f)
- cache an mp3's probed duration by size and mtime (e7860f6)
- cover the /regen hint for a skipped track (6cae001)
- both versions are made at once; ad-lib lines count as sung (606a106)
- drop the unused messageId parameter of startJob (460a7eb)
- load the second aligner only when Whisper puts a word off (541b6f4)
- run Whisper once, with word timestamps (7f8088c)
- update harness to 3.3.0 (f966dcd)
- drop the karaoke + backing test version (3b07f03)

## 0.25.0 (2026-12-03)

### Features

- render a karaoke + backing test version with the bracketed backing heard (d52aa67)
- check word times against two other marks and the fill on the video (4def0bc)
- keep backing vocals off by default (dddd561)
- hide bracketed backing and keep it in the mix when sung (1565371)
- render the karaoke version from the backing mix (8c682c2)
- check for a voice under a line and labels on screen (a24d30f)
- keep the voice outside the lyric lines in the karaoke mix (ca3c9fe)
- compare LRCLIB and mychords lyrics with what was heard (90f3013)
- write out repeats in lyrics (b2fcb12)
- look for lyrics on mychords.net, then use the transcript (66bcd38)

### Fixes

- decode the HTML codes in pisni.in.ua lyrics (ead4552)
- check a second singer's fill and storyboard long songs (d1fc878)
- take the lyrics that cover the most of what was heard (180d46d)
- take the lyrics from the first site that fits, pisni.in.ua first (5702679)
- drop the spoken lines around the song that the recording lacks (bd67c95)
- drop the chord sheets' «N.C» rows from the lyrics (1a4614b)
- measure a word's fill only while its line shows (2b22e2f)
- judge and spread lines by their own words, not their bracketed backing (698b673)
- align without any bracketed backing the model does not hear (65f2ace)
- keep word timing on the full lines and hide brackets only on screen (ba11585)
- keep backing off the words in the smoothed mix (1afeae2)
- document where untexted-voice runs and test the gate merge (d555450)
- verify the mix only for the music version (72c36b4)
- strip and flag every form of a repeat marker (1a424ce)
- keep LRCLIB synced lyrics unless another text is clearly closer (9085a20)
- lines no longer late on words the aligner cannot hear (9c398ff)
- drop labels, tab rows and markers from plain lyrics (a350460)
- a storyboard with a numpy count-in pause (714f132)
- keep the videos when the one-colour re-run fails, a short review timeout (c31adea)
- colour by the clearest split of the voices, up to the credited singers (261da96)

### Other

- one setup for the done and problems tests (4750afa)
- catalogue notes from the remade songs (d798ab5)

## 0.24.0 (2026-12-03)

### Features

- list what is left to check under the video (8017419)
- review the storyboard of every video with Claude (0cc8668)
- a storyboard of the video (7bea869)
- fix what the checks find before the render (8134503)
- the karaoke topic picks up songs made outside the bot (d388208)
- karaoke songs grouped by language, artist tags (f74c34e)
- checks with ids, the hang and early checks (9cd7dd8)
- show Telegram Web A limited to the bot's chats (bcd3186)
- tell the Mac app its chats instead of mirroring them (63f9127)
- show the job in the version question it answers (8d7d44f)
- collapse the sidebar to an icon rail (80f1b54)
- show the app logo and name the agent chat (7941c2a)
- send messages and files from the window (9ffc1d2)
- show the chat and the library topics (76e4f10)
- wire the bot, tray, settings and notifications (98796e0)
- serve data/ files to the window (18334fe)
- start and stop the bot (35e915e)
- add the Electron app skeleton (dcaaa8c)
- talk to the Mac app over the IPC channel (2bb1115)
- keep the library topics for the app (f7557ad)
- show result files under the «Done» messages (cd3551e)
- take messages, files and presses from the app (5f730cc)
- record the owner's messages from Telegram (a644b3a)
- record what the bot sends to the owner (250f101)
- record the owner's chat with the bot (76f9638)
- rename the topics to "Karaoke videos" and "YouTube summary" (df9261a)

### Fixes

- the storyboard's first frame and the word being sung (72a4075)
- align the words only up to where the voice ends (31c6fe5)
- show a line at most 3 s early and hide it 1 s after (a403a72)
- one colour when the voices do not split clearly (741efe2)
- count singers from the credits, one colour when unsure (ff11bec)
- keep each version question's own song (6b1ab27)
- show the bot's edits to library topic messages (2c21439)
- give the sandbox real paths when data/ is a symlink (e410a8d)
- link a scheme in the owner's text only at a word's start (90e0711)
- give each settings save its own temp file (3ffb24d)
- keep the online status across a window reload (9d5ca21)
- report a bot crash even when its pipes stay open (f5b0e7f)
- disable bot buttons while it is down and link the owner's text (ba8c036)
- show a photo, sticker or video note from the phone by name (6a509d9)
- show the result files under the Done line in the Mac app (2f20e08)
- refill the window after a reload and keep dropped files' ids (0306663)
- keep the history safe and the app's messages and files right (8b305f0)
- start one bot at a time and keep the crash's last lines (478c74d)
- resolve the @ alias in renderer tests (f82e969)
- never let showing files break a feature (4422297)
- keep updates flowing when a record listener throws (23c0928)

### Other

- update harness to 3.0.3 (b267aa4)
- use the machine-wide copies of the harness skills (74508d7)
- update harness to 3.0.1 (4770be9)
- a catalogue of checks and the review skill (69a2ac0)
- clear the knip and env-sync reds (3902ed5)
- wait for the topic save before removing the test folder (eb0ee0f)
- describe the Mac app (fd18317)
- note the automatic subtitles for videos over an hour (86649e1)
- update harness to 2.6.0 (0ffafca)
- add the electron stack (33c733c)
- update harness to 2.4.0 (d517137)

## 0.23.0 (2026-12-02)

### Features

- fix misheard names and terms before a summary is published or voiced (d2805aa)

### Fixes

- stop the local Bot API server only after the bot has stopped (d9dddd1)
- voice summaries without times, with pauses between sections (8322f13)

## 0.22.0 (2026-12-02)

### Features

- run on a sandboxed local Bot API server with --local (e9752c0)

### Other

- keep the feature texts, how-it-works and module list in step with the code (bc7715b)

## 0.21.0 (2026-12-01)

### Features

- summarise a sent recording in its own topic (e521859)

## 0.20.1 (2026-11-30)

### Other

- split the vocals twice as fast and encode the picture once for both versions (e21052e)

## 0.20.0 (2026-11-29)

### Features

- redo only the steps a change touches (e22f6b2)
- remake the karaoke videos with npm run karaoke:remake (3c978a7)
- dim the clip under the lyrics by half (1bc5f39)
- show the recognised lyrics in a collapsed quote (390036f)
- upload karaoke to Bunny Stream with a page of all songs (cbbde2b)
- landscape poster on the library card (9954f38)
- widen a square clip to a landscape video with blurred sides (9c3e62e)
- name each job as its status does (b445c7c)
- number the queue from the running job and pick the job to cancel from a menu (4432371)

### Fixes

- find lyrics filed under another spelling of the artist or the song (a6b2dd3)
- skip re-aligning a line into a window too short for it (10f5a82)
- find the lyrics of songs it missed (e9d63b4)
- answer a button press before the slow card sync (ab9a60f)
- skip re-aligning lines between tangled neighbours (bc3aeb7)
- tell duet singers apart in a sung intro and in a joint Genius artist (739c982)
- report a video not uploaded because YouTube is off (5a96f49)
- name each video of a two-version job by its own version (d8586c6)

## 0.19.0 (2026-11-29)

### Features

- colour duet lines by singer in the karaoke video (f8f7530)
- colour each singer's lyric lines (db8e6f7)
- embed each lyric line's voice with the singer-identity model (8f1f0ef)
- split lyric lines into singers by voice clusters (695c44d)
- count a song's performers from its description, Genius or title (1aaa7e7)
- add a Genius client that finds a song's artists (1f75764)

### Fixes

- look a band named «A & B» up on Genius by its whole name (6374351)
- find a line's nearest singer by its word times (020c2ac)

### Other

- name the voice tests after their module (e6c233d)

## 0.18.0 (2026-11-29)

### Breaking

- the Telegram variables take the TELEGRAM_ prefix (a75f534)

### Features

- /queue lists the jobs, buttons cancel and stop them (b3257c8)
- a running job stops with a button (c666333)
- jobs wait in a queue instead of being refused (b9100a1)
- errors reply to the user's message (105d56f)
- cards and book questions reply to the user's message (d9bdfc0)

### Fixes

- lyrics go to their song, no cross-chat replies (5042289)

### Other

- update harness to 2.0.0 (16b8fdc)
- move the research reports rule to the global CLAUDE.md (764ce15)
- check the Bot API docs before claiming what Telegram can do (e65ef33)

## 0.17.0 (2026-11-28)

### Features

- the publish status shows one line per kind and the changed books (41e2af1)
- the audio caption lists its sections with their times (1ce0531)

## 0.16.0 (2026-11-28)

### Features

- long videos use automatic subtitles and show Whisper progress (f8f7268)
- the card button only uploads a video made before (6f3e4ec)
- sync the karaoke and summary topics when the bot starts (c35b0e6)
- the version button shows the job step while it is made (de01de6)
- no videos in the group, only the cards (1d8b94f)
- one card per song, its buttons open or make each version (1261715)

### Fixes

- the bot says at start which YouTube settings are missing (2fa0792)
- the make button shows its progress at once and every step (d674ee2)

### Other

- hooks run the checks on the Node version of .nvmrc (0c31469)

## 0.15.2 (2026-11-27)

### Fixes

- voice buttons show gender and language; promo video (4882cb5)

## 0.15.1 (2026-11-27)

### Other

- a shorter readme with the features as steps (a65a3ac)

## 0.15.0 (2026-11-27)

### Features

- npm run setup, missing programs marked in the menu, setup guides (f9ecd1f)

## 0.14.0 (2026-11-27)

### Features

- summaries of English videos in both languages; one status format for every job (5752254)

## 0.13.1 (2026-11-27)

### Other

- shared code in src/lib, one Python package, audit fixes (2f7c44f)

## 0.13.0 (2026-11-26)

### Features

- voiced summaries, pinned contents and topic icons (ad612ca)

## 0.12.0 (2026-11-26)

### Features

- live publish progress, restart on npm start, AI usage history (5821580)

## 0.11.0 (2026-11-26)

### Features

- summarise a YouTube video in Ukrainian; EPUB from a PDF (95d8d42)

## 0.10.0 (2026-11-26)

### Features

- parts list their chapter titles; book cover as album art (01eb3b2)

## 0.9.1 (2026-11-26)

### Fixes

- voicing at low priority with a limited GPU cache (159e91a)

## 0.9.0 (2026-11-26)

### Features

- tracks follow the book's chapters (64a585a)

## 0.8.0 (2026-11-26)

### Features

- time left in progress, one folder per book, audio albums and book cards (f5084a2)

## 0.7.0 (2026-11-26)

### Features

- parallel translation with its cost; one status message for voicing (b8ca8bd)

## 0.6.1 (2026-11-26)

### Other

- readme banner, icons and badges (bd23eb2)

## 0.6.0 (2026-11-26)

### Features

- short menu commands with emoji; library sync edge cases (c33a86f)

## 0.5.0 (2026-11-26)

### Features

- mirror books and karaoke into a Telegram forum group (1f249de)

## 0.4.0 (2026-11-26)

### Features

- one action card for a sent book or link (69bb33c)

## 0.3.0 (2026-11-26)

### Features

- check chunks and find glossary terms in Python (bddb0c8)

## 0.2.0 (2026-11-25)

### Features

- translate books from Telegram with Claude and a glossary (0d1a91f)

## 0.1.0 (2026-11-25)

### Features

- Audiobook: voices EPUB and text PDF books (HolosTTS for Ukrainian, Kokoro-82M for English) and sends an mp3 per chapter
- Karaoke: makes a karaoke video from a YouTube link, with the words lighting up as they are sung, and sends it to Telegram or to a YouTube playlist
- Book: writes a book (EPUB or PDF) to book.md once, so later loads read it from there, and detects ru books
