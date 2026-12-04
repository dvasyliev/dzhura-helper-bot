# Karaoke test data

Every file is cut from a real song, holds no sound, and is named `NNN_<song>_<case>` with the next free number in its folder.

- `songs/`: a snapshot of 20–30 s of a song, holding what the models heard there. The `.json` holds the lyric lines and
  Whisper's words; the `.npz` holds the alignment model's odds and the voice's loudness. `test_songs.py` runs the whole
  line placement on them. Each mistake reported in a video gets one. Cut it with
  `uv run python -m dzhura_helper_bot.karaoke.snapshot "<song folder>" <start> <end> NNN_<song>_<case>`
  (`--singers` for a colour mistake).
- `steps/`: the input of one step, taken mid-pipeline, which a snapshot cannot hold. The file is in the format that step
  reads: `.json` for lines and words with times, `.txt` for a lyrics page. Its test calls only that step.

What each mistake was and which check catches it: [docs/karaoke-checks.md](../../../docs/karaoke-checks.md).
