# Changelog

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
