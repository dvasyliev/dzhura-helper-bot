"""Where Whisper's word times and ours agree: the other marks are read only for a song where they differ."""

import re

from dzhura_helper_bot.karaoke.align import lead

WORD_TIME = 0.5  # a word's start or end may be this far from where it is sung (or, on the video, from the subtitles)
MARK_REACH = 4.0  # the same word in another mark further than this is another repeat of it
DOUBT = 0.45  # Whisper puts a word this far off: WORD_TIME less the 1/100 s rounding of the subtitles, with margin


def plain(text: str) -> str:
    return re.sub(r"[^\w]", "", text.lower())


def nearest(marks: list[dict], text: str, at: float) -> dict | None:
    near = [m for m in marks if plain(m["text"]) == plain(text) and abs(m["start"] - at) < MARK_REACH]
    return min(near, key=lambda m: abs(m["start"] - at)) if near else None


def in_doubt(lines: list[dict], heard: list[dict]) -> bool:
    """Whisper puts a shown word's start or end more than DOUBT off ours. `word-time` needs both other marks that far
    off on one side, so with no such word it reports nothing whatever the second aligner says."""
    for line in lines:
        for w in lead(line)["words"]:
            if not plain(w["text"]):
                continue
            mark = nearest(heard, w["text"], w["start"])
            if mark and (abs(w["start"] - mark["start"]) > DOUBT or abs(w["end"] - mark["end"]) > DOUBT):
                return True
    return False
