"""LRCLIB line times under any winning lyrics text: the text stays the winner's, LRCLIB only says when its lines start."""

import difflib
import json
import os
import sys
from collections.abc import Callable
from statistics import median

import numpy as np

from dzhura_helper_bot.karaoke.agree import WORD_TIME, plain
from dzhura_helper_bot.karaoke.lyrics import Line, parse_lrc

CACHE = "lrclib.json"
# Share of the winner's words that must be in LRCLIB's synced lyrics, in order, to take its times.
MIN_SHARE = 0.8  # measured on 12 songs with synced lyrics: the same version matches 0.88-1.00, another one 0.01-0.68


MIN_RUN = 2  # words in a row the same in both texts, so a lone common word («А», «я») does not match on its own


def word_anchors(lines: list[list[str]], synced: list[Line]) -> tuple[dict[tuple[int, int], float], float]:
    """Where LRCLIB's lines start in a text split differently: (line, word) of `lines` (each a line's words) → the start
    of the synced line that begins on that word, matched word by word in order; and the share of the text's words
    matched."""
    ours = [(i, j, key) for i, words in enumerate(lines) for j, word in enumerate(words) if (key := plain(word))]
    theirs = [(k, n == 0, key) for k, line in enumerate(synced) for n, key in enumerate(_keys(line["text"]))]
    matcher = difflib.SequenceMatcher(None, [o[2] for o in ours], [t[2] for t in theirs], autojunk=False)
    anchors: dict[tuple[int, int], float] = {}
    matched = 0
    for a, b, size in matcher.get_matching_blocks():
        if size < MIN_RUN:
            continue
        matched += size
        for n in range(size):
            k, first, _ = theirs[b + n]
            start = synced[k]["lrc_start"]
            if first and start is not None:
                anchors[ours[a + n][:2]] = start
    return anchors, matched / len(ours) if ours else 0.0


def lrc_offset(anchored: list[tuple[float, float]], onsets: np.ndarray) -> float:
    """How late LRCLIB's times run, from (LRC time, our word's start) pairs: the median of the vocal onset nearest each
    word (within WORD_TIME; else the word's start) minus its LRC time. 0 with no pairs."""
    if not anchored:
        return 0.0
    gaps = []
    for lrc, start in anchored:
        near = onsets[np.abs(onsets - start) <= WORD_TIME] if len(onsets) else onsets
        sung = float(near[np.argmin(np.abs(near - start))]) if len(near) else start
        gaps.append(sung - lrc)
    return float(median(gaps))


def cached_synced(work: str) -> list[Line]:
    """LRCLIB's synced lines kept in the song's folder (add_times); none when it was not asked or had none."""
    path = os.path.join(work, CACHE)
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return parse_lrc(json.load(f)["synced"])


def word_times(shown: list[dict], synced: list[Line], onsets: np.ndarray) -> dict[tuple[int, int], float]:
    """(line, word) of the shown lines → the LRCLIB start of the synced line beginning on that word, its offset removed;
    none when too few words match."""
    anchors, share = word_anchors([[w["text"] for w in ln["words"]] for ln in shown], synced)
    if share < MIN_SHARE:
        return {}
    offset = lrc_offset([(t, shown[i]["words"][j]["start"]) for (i, j), t in anchors.items()], onsets)
    return {key: round(t + offset, 3) for key, t in anchors.items()}


def _keys(text: str) -> list[str]:
    return [key for key in map(plain, text.split()) if key]


def match_times(lines: list[Line], synced: list[Line]) -> list[Line]:
    """The lines with LRCLIB's start on each one that begins where a synced line begins, matched word by word in order
    (the two texts may split the lines differently; a repeat written out in only one of them leaves one of its lines
    without a time); the lines as they are when too few words match."""
    anchors, share = word_anchors([ln["text"].split() for ln in lines], synced)
    if share < MIN_SHARE:
        return lines
    return [{**ln, "lrc_start": anchors.get((i, 0))} for i, ln in enumerate(lines)]


def add_times(work: str, lines: list[Line], find: Callable[[], dict | str | None]) -> list[Line]:
    """`lines` timed by LRCLIB's synced lyrics of the song when none has a time yet. What LRCLIB answered is kept in the
    song's folder (lrclib.json), so a later run does not ask again; an answer that did not come is asked for again."""
    if not lines or any(ln["lrc_start"] is not None for ln in lines):
        return lines
    path = os.path.join(work, CACHE)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            synced = json.load(f)["synced"]
    else:
        found = find()
        if found == "unreachable":
            return lines
        synced = (found.get("syncedLyrics") or "") if isinstance(found, dict) else ""
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"synced": synced}, f, ensure_ascii=False)
    timed = match_times(lines, parse_lrc(synced)) if synced else lines
    print(f"lrclib times: {sum(ln['lrc_start'] is not None for ln in timed)} of {len(lines)} lines", file=sys.stderr)
    return timed
