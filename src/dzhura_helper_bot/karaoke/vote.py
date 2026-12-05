"""Each shown word's time as the vote of every mark that has it, and where the marks disagree.

The marks are our own word times (MMS, with the fixes made since), the second aligner's and Whisper's, all in song time.
The vote is the median start and end; the spread is the widest gap between the marks' starts or ends. The `vote` check
is a note only: `vote_notes` is printed by the verify command and decides nothing (no fix or exit code reads it).
"""

import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from statistics import median

from dzhura_helper_bot.karaoke.agree import WORD_TIME, nearest, plain
from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.timing import heard_marks, second_marks
from dzhura_helper_bot.karaoke.verify import Problem

UNSURE = 0.3  # the marks of a word spread over more than this: the word is unsure
MIN_MARKS = 3  # the check needs this many marks, ours included


@dataclass(frozen=True)
class Vote:
    word: dict  # our own word
    start: float  # the median start of the marks that have it
    end: float
    spread: float
    marks: int


def votes(words: list[dict], others: Sequence[list[dict]]) -> list[Vote]:
    """The vote of each word of `words` with a letter in it, over itself and the nearest same word of every list in
    `others` (a mark of another repeat of the word, 4 s away or more, does not count)."""
    out = []
    for word in words:
        if not plain(word["text"]):
            continue
        found = [word, *filter(None, (nearest(m, word["text"], word["start"]) for m in others))]
        starts, ends = [m["start"] for m in found], [m["end"] for m in found]
        spread = max(max(starts) - min(starts), max(ends) - min(ends))
        out.append(Vote(word, median(starts), median(ends), spread, len(found)))
    return out


def unsure(all_votes: list[Vote]) -> list[Vote]:
    return [v for v in all_votes if v.spread > UNSURE]


def off_median(all_votes: list[Vote]) -> list[Vote]:
    """The words, of three marks or more, whose start or end is over WORD_TIME from the median of the marks."""
    return [
        v
        for v in all_votes
        if v.marks >= MIN_MARKS
        and (abs(v.word["start"] - v.start) > WORD_TIME or abs(v.word["end"] - v.end) > WORD_TIME)
    ]


def vote_notes(shown: list[dict], second: list[dict], heard: list[dict], pause: float) -> list[Problem]:
    """A note for each shown word of `shown` (song time) the other marks put over WORD_TIME away, in video time."""
    words = [w for line in shown for w in line["words"]]
    return [
        Problem(
            "vote",
            v.word["start"] + pause,
            f"«{v.word['text']}» is {v.word['start'] - v.start:+.1f} s at the start and {v.word['end'] - v.end:+.1f} s "
            f"at the end off the median of {v.marks} marks",
        )
        for v in off_median(votes(words, [second, heard]))
    ]


def work_notes(work: str) -> list[Problem]:
    """vote_notes on a song folder; none for a song Whisper's marks do not cover (not Ukrainian)."""
    heard = heard_marks(work)
    if heard is None:
        return []
    shown = split_backing(json.loads(Path(work, "aligned.json").read_text(encoding="utf-8")))
    pause = json.loads(Path(work, "countin.json").read_text(encoding="utf-8"))["pause"]
    return vote_notes(shown, second_marks(work), heard, pause)
