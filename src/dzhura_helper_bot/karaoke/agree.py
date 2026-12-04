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


MAX_MOVE = 2.0  # a word is never moved further than this


def move_agreed(lines: list[dict], second: list[dict], heard: list[dict]) -> list[dict]:
    """The lines with each shown word that both other marks put the same way off (more than WORD_TIME, agreeing with
    each other) moved to their mean, keeping its length and its gap to the shown words around it; `lines` itself when
    none moved. Bracketed backing is never moved."""
    words = [[dict(w) for w in lead(ln)["words"]] for ln in lines]
    flat = [w for row in words for w in row]
    moved = False
    for i, w in enumerate(flat):
        b, h = nearest(second, w["text"], w["start"]), nearest(heard, w["text"], w["start"])
        if not (b and h) or abs(b["start"] - h["start"]) > WORD_TIME:
            continue
        away = [m["start"] - w["start"] for m in (b, h)]
        if not (all(a > WORD_TIME for a in away) or all(a < -WORD_TIME for a in away)):
            continue
        shift = (b["start"] + h["start"]) / 2 - w["start"]
        before = flat[i - 1]["end"] if i else float("-inf")
        after = flat[i + 1]["start"] if i + 1 < len(flat) else float("inf")
        if abs(shift) > MAX_MOVE or w["start"] + shift < before or w["end"] + shift > after:
            continue
        w["start"], w["end"] = w["start"] + shift, w["end"] + shift
        moved = True
    if not moved:
        return lines
    return [{**ln, "words": [*row, *ln["words"][len(row) :]]} for ln, row in zip(lines, words, strict=True)]
