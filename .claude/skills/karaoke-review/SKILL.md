---
name: karaoke-review
description: Use when a karaoke video has a mistake (colours, line timing, a word or line wrong, sound off), or when asked to review a karaoke song and make sure the mistake is caught automatically from now on.
---

# Karaoke review

A mistake found once must be checked automatically forever. The catalogue is `docs/karaoke-checks.md`; read it first.

Run heavy commands (a remake, a render) in the background, one at a time, and wait for them to end.

## Steps

1. Run the measured checks on the song's folder in `data/karaoke/`:
   `uv run python -m dzhura_helper_bot.karaoke.verify "<song folder>" "<video file name in that folder>"`.
   Each line is `m:ss.ss text`; the check ids are in the catalogue.
2. Look at the storyboard: Read every `<song folder>/storyboard/sheet-*.jpg`, then `expected.json` next to them. The bot writes them after each render. A song with none is remade first, in the background, while the bot is idle, one song at a time: `npm run karaoke:remake -- "<folder name in data/karaoke>"` (the script loads the project's env file; the header comment of `src/features/karaoke/remake-all.ts` says how it is limited to one song).
3. Read the new lines of `data/karaoke/review-log.jsonl` for the song (`{song, at, kind, line, note, date}`): what Claude's own review found when the video was made.
4. For each mistake no check caught (the owner's words, or what you see on a sheet), find it in the catalogue.
   - Already there: the check exists and missed it. Fix the check or the fix behind it.
   - Not there, and it can be measured (times, lengths, positions in the words, the subtitle file, the sound): write the test first in `tests/karaoke/`, built from that song's data (a trimmed copy in `tests/karaoke/fixtures/`, with its line in the index of that folder's README), then the check in `src/dzhura_helper_bot/karaoke/verify.py` that makes it pass, then a catalogue row (symptom in the owner's words, check id, where it runs, fix, the song). One commit.
   - Not there, and only the eye sees it (a look, not a number): add the kind to the list in `src/features/karaoke/review.md` and to `KINDS` in `src/features/karaoke/review.ts` (any kind not in `KINDS` is logged as `other`, so step 5 could not count it), with a case in `src/features/karaoke/review.test.ts`, and a catalogue row. One commit.
5. Every mistake the owner reported in the timing, the lines or the colours (fixed or not) also gets a song snapshot, so a later change to the algorithm cannot bring it back unnoticed:
   - Cut it from the song's folder, a stretch of 20–30 s around the mistake, with the next free number: `uv run python -m dzhura_helper_bot.karaoke.snapshot "<song folder>" <start s> <end s> NNN_<song>_<case>` (snake_case in Latin letters; add `--singers` for a colour mistake). It keeps only that stretch's lines, the models' words and numbers, no sound, and goes into git.
   - Add a test in `tests/karaoke/test_songs.py` that asserts what the owner expects there. Check it fails with the fix turned off. A mistake not fixed yet gets `pytest.mark.xfail(strict=True, reason="known, not fixed: ...")`; when a fix makes it pass, strict fails, so remove the mark.
   - These run with the other Python tests: the end-of-turn hook, before a push and on GitHub.
6. A `kind` that appears 2 or more times in `review-log.jsonl` with no measured check for it is a candidate for step 4: look for what can be measured.
7. After a fix to the timing or the checks, do not remake songs to see what it did: save a run before the fix (`npm run karaoke:check-all -- --save <file>`), and after it run `npm run karaoke:check-all -- --compare <file>`. It replays the timing and ad-lib rounds on the cached inputs of every song in a scratch copy (no render, no upload, the song folders stay as they are) and prints only the songs whose problems changed, new ones first. Remake only the songs it changes (`npm run karaoke:remake`).
