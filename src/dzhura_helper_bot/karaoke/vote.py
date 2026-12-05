"""Each shown word's time as the vote of every mark that has it, and where the marks disagree.

The marks are the two CTC aligners as one (the mean of our own word times, MMS with the fixes made since, and the second
aligner's), Whisper's words, and for the start only the vocal onset nearest it and the LRCLIB time of a word an LRC line
starts on (its offset removed), all in song time. The vote is the median start and end; the spread is the widest gap
between the marks' starts or ends. The `vote` check is a note only: `vote_notes` is printed by the verify command and
decides nothing (no fix or exit code reads it).
"""

import json
from dataclasses import dataclass
from pathlib import Path
from statistics import mean, median

import numpy as np

from dzhura_helper_bot.karaoke.agree import WORD_TIME, nearest, plain
from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.lrc_times import cached_synced, word_times
from dzhura_helper_bot.karaoke.sounding import voice_of
from dzhura_helper_bot.karaoke.timing import heard_marks, second_marks
from dzhura_helper_bot.karaoke.verify import Problem, vocals

UNSURE = 0.3  # the marks of a word spread over more than this: the word is unsure
MIN_MARKS = 3  # the check needs this many marks at the start, the CTC one included


@dataclass(frozen=True)
class Vote:
    word: dict  # our own word
    start: float  # the median start of the marks that have it
    end: float
    spread: float
    marks: int  # marks at the start


def votes(
    words: list[dict],
    second: list[dict],
    heard: list[dict],
    onsets: np.ndarray | None = None,
    lrc: dict[int, float] | None = None,
) -> list[Vote]:
    """The vote of each word of `words` with a letter in it: the CTC mark (at the start, the word averaged with the
    second aligner's nearest same word; at the end, each of the two on its own), Whisper's nearest same word (a mark of
    another repeat of the word, 4 s away or more, does not count), and at the start the onset within WORD_TIME nearest
    Whisper's start (the word's own when Whisper is over WORD_TIME from it) and its LRCLIB time (`lrc`, by the word's
    index)."""
    out = []
    for n, word in enumerate(words):
        if not plain(word["text"]):
            continue
        other = nearest(second, word["text"], word["start"])
        whisper = nearest(heard, word["text"], word["start"])
        starts = [
            mean([word["start"], other["start"]]) if other else word["start"],
            *([whisper["start"]] if whisper else []),
        ]
        ends = [m["end"] for m in filter(None, [word, other, whisper])]
        if onsets is not None and len(near := onsets[np.abs(onsets - word["start"]) <= WORD_TIME]):
            to = whisper["start"] if whisper and abs(whisper["start"] - word["start"]) <= WORD_TIME else word["start"]
            starts.append(float(near[np.argmin(np.abs(near - to))]))
        if lrc and n in lrc:
            starts.append(lrc[n])
        spread = max(max(starts) - min(starts), max(ends) - min(ends))
        out.append(Vote(word, median(starts), median(ends), spread, len(starts)))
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


def line_votes(
    shown: list[dict],
    second: list[dict],
    heard: list[dict],
    onsets: np.ndarray | None = None,
    lrc: dict[tuple[int, int], float] | None = None,
) -> list[Vote]:
    """The votes of the words of the shown lines; `lrc` is lrc_times.word_times of these lines."""
    keys = [(i, j) for i, line in enumerate(shown) for j in range(len(line["words"]))]
    words = [shown[i]["words"][j] for i, j in keys]
    by_index = {n: lrc[key] for n, key in enumerate(keys) if lrc and key in lrc}
    return votes(words, second, heard, onsets, by_index)


def vote_notes(
    shown: list[dict],
    second: list[dict],
    heard: list[dict],
    pause: float,
    onsets: np.ndarray | None = None,
    lrc: dict[tuple[int, int], float] | None = None,
) -> list[Problem]:
    """A note for each shown word of `shown` (song time) the other marks put over WORD_TIME away, in video time; `lrc`
    is lrc_times.word_times of these lines."""
    return [
        Problem(
            "vote",
            v.word["start"] + pause,
            f"«{v.word['text']}» is {v.word['start'] - v.start:+.1f} s at the start and {v.word['end'] - v.end:+.1f} s "
            f"at the end off the median of {v.marks} marks",
        )
        for v in off_median(line_votes(shown, second, heard, onsets, lrc))
    ]


def work_notes(work: str) -> list[Problem]:
    """vote_notes on a song folder; none for a song Whisper's marks do not cover (not Ukrainian)."""
    heard = heard_marks(work)
    if heard is None:
        return []
    shown = split_backing(json.loads(Path(work, "aligned.json").read_text(encoding="utf-8")))
    pause = json.loads(Path(work, "countin.json").read_text(encoding="utf-8"))["pause"]
    onsets = voice_of(vocals(work)).onsets
    return vote_notes(shown, second_marks(work), heard, pause, onsets, word_times(shown, cached_synced(work), onsets))
