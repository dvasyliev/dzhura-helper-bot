"""LRCLIB line times under any winning lyrics text: the text stays the winner's, LRCLIB only says when its lines start."""

import difflib
import json
import os
import sys
from collections.abc import Callable

from dzhura_helper_bot.karaoke.agree import plain
from dzhura_helper_bot.karaoke.lyrics import Line, parse_lrc

CACHE = "lrclib.json"
# Share of the winner's lines that must have the same words in LRCLIB's synced lyrics, in order, to take its times.
MIN_SHARE = 0.7  # measured on 12 songs with synced lyrics: the same version matches 0.77-1.00, another one 0.03-0.60


def match_times(lines: list[Line], synced: list[Line]) -> list[Line]:
    """The lines with LRCLIB's start on each one whose words equal a synced line's, matched in order (a repeat written out
    in only one of the texts leaves one of its lines without a time); the lines as they are when too few match."""
    keys = [plain(ln["text"]) for ln in lines]
    theirs = [plain(ln["text"]) for ln in synced]
    blocks = difflib.SequenceMatcher(None, keys, theirs, autojunk=False).get_matching_blocks()
    start = {i + k: synced[j + k]["lrc_start"] for i, j, size in blocks for k in range(size) if keys[i + k]}
    if len(start) < MIN_SHARE * len(lines):
        return lines
    return [{**ln, "lrc_start": start.get(i)} for i, ln in enumerate(lines)]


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
