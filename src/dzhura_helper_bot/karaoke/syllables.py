"""Words timed by the notes the voice sings: the vocal stem cut into notes (at onsets and pitch jumps), each word's
text cut into syllables (one per vowel), and the syllables matched to the notes in order. The expected times come from
the vote of the marks (vote.py); a syllable starts on its note, holds on over the notes after it, and syllables of fast
rap sharing one note keep their voted time. A word with several syllables gets their starts (`syllables`), so the
subtitles fill it syllable by syllable."""

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
from swift_f0 import FRAME_PERIOD

from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.held import pitch
from dzhura_helper_bot.karaoke.lrc_times import cached_synced, word_times
from dzhura_helper_bot.karaoke.sounding import REACH, Voice, _runs, voice_of
from dzhura_helper_bot.karaoke.timing import heard_marks, second_marks
from dzhura_helper_bot.karaoke.verify import Problem, check_song, vocals
from dzhura_helper_bot.karaoke.vote import MIN_MARKS, line_votes
from dzhura_helper_bot.karaoke.word_syllables import SYLLABLE

JUMP = 1.0  # semitones off the running pitch that start a new note
MIN_NOTE = 0.06  # a note is at least this long; a shorter piece joins the one before
SIGMA = 0.1  # seconds off the expected start that cost as much as one note held on
MELISMA = 0.3  # cost of a syllable held on over one more note
SHARE = 1.5  # cost of a syllable sharing its note with the one before (fast rap); none for a word with no vowel
LEAD_SKIP = 1.0  # cost of an unsung note just before the line's first syllable, joined to the next note
TAIL_SKIP = 2.0  # cost of an unsung note after the line's last syllable, joined to the note before
GAP = 0.12  # notes this close are one stretch of voice: skipping one of them costs
MIN_PIECE = 0.03  # a note clipped shorter than this to the line's reach is left out
LATER = 1.0  # how far after the line's last word its last note may end
PAST = 3.0  # cost per second of a syllable held on past the line's voted end


@dataclass(frozen=True)
class _Syllable:
    word: int  # index of its word in the line
    expected: float  # its start, from the word's voted time
    free: bool  # a word with no vowel: sharing a note costs nothing


def _pitch_cuts(voice: Voice, midi: np.ndarray) -> set[int]:
    """The voice frames where the pitch leaves the running pitch by over JUMP."""
    cuts: set[int] = set()
    if not len(midi):
        return cuts
    times = np.arange(len(voice.voiced)) * voice.frame
    track = midi[np.minimum((times / FRAME_PERIOD).astype(int), len(midi) - 1)]
    level = np.nan
    for i, note in enumerate(track):
        if np.isnan(note):
            continue
        if not np.isnan(level) and abs(note - level) > JUMP:
            cuts.add(i)
        level = note if np.isnan(level) else 0.7 * level + 0.3 * note
        if abs(note - level) > JUMP:
            level = note
    return cuts


def notes(voice: Voice, midi: np.ndarray) -> list[tuple[float, float]]:
    """(start, end) of each sung note: the voiced runs cut at the onsets and where the pitch (`midi`, per
    FRAME_PERIOD) jumps, no piece shorter than MIN_NOTE."""
    cuts = {round(t / voice.frame) for t in voice.onsets} | _pitch_cuts(voice, midi)
    out = []
    for first, last in _runs(voice.voiced):
        edges = [first]
        for cut in sorted(c for c in cuts if first < c < last):
            if (cut - edges[-1]) * voice.frame >= MIN_NOTE:
                edges.append(cut)
        if (last - edges[-1]) * voice.frame < MIN_NOTE and len(edges) > 1:
            edges.pop()
        edges.append(last)
        out += [(a * voice.frame, b * voice.frame) for a, b in zip(edges, edges[1:])]
    return out


def _syllables(words: list[dict], prior: list[tuple[float, float]]) -> list[_Syllable]:
    out = []
    for k, word in enumerate(words):
        start, end = prior[k]
        count = len(SYLLABLE.findall(word["text"].lower()))
        if not count:
            out.append(_Syllable(k, start, True))
        out += [_Syllable(k, start + (end - start) * q / count, False) for q in range(count)]
    return out


def _joined(cand: list[tuple[float, float]], n: int) -> bool:
    """Whether note n runs on into note n + 1 (one stretch of voice)."""
    return cand[n + 1][0] - cand[n][1] < GAP


def _match(sy: list[_Syllable], cand: list[tuple[float, float]], until: float) -> dict[int, list[int]]:
    """The notes of each syllable at the least cost: each syllable starts on a note near its expected time and may
    hold on over the next notes (the longer past `until`, the line's voted end, the dearer) or share the note before."""
    size, count = len(sy), len(cand)
    cost = np.full((size, count), np.inf)
    back: dict[tuple[int, int], tuple[int, int] | None] = {}
    lead = 0.0
    for n in range(count):
        cost[0, n] = abs(cand[n][0] - sy[0].expected) / SIGMA + lead
        back[(0, n)] = None
        lead += LEAD_SKIP if n + 1 < count and _joined(cand, n) and cand[n + 1][0] - cand[n][0] < REACH else 0.0
    for s in range(size):
        for n in range(count):
            moves = []
            if s and n:
                moves.append((cost[s - 1, n - 1] + abs(cand[n][0] - sy[s].expected) / SIGMA, (s - 1, n - 1)))
            if n:
                past = PAST * max(0.0, cand[n][1] - max(cand[n][0], until))
                moves.append((cost[s, n - 1] + MELISMA + past, (s, n - 1)))
            if s:
                moves.append((cost[s - 1, n] + (0.0 if sy[s].free else SHARE), (s - 1, n)))
            for c, step in moves:
                if c < cost[s, n]:
                    cost[s, n], back[(s, n)] = c, step
    tail, skipped = np.zeros(count), 0.0
    for n in range(count - 1, -1, -1):
        tail[n] = skipped
        skipped += TAIL_SKIP if n and _joined(cand, n - 1) else 0.0
    at: tuple[int, int] | None = (size - 1, int(np.argmin(cost[size - 1] + tail)))
    notes_of: dict[int, list[int]] = {}
    while at is not None:
        notes_of.setdefault(at[0], []).insert(0, at[1])
        at = back[at]
    return notes_of


def _times(sy: list[_Syllable], cand: list[tuple[float, float]], notes_of: dict[int, list[int]]) -> list[list[float]]:
    """[start, end] of each syllable: from its first note's start (its voted time inside a note it shares) to its last
    note's end."""
    times: list[list[float]] = []
    for s in range(len(sy)):
        first, last = notes_of[s][0], notes_of[s][-1]
        if s and notes_of[s - 1][-1] == first:
            before = times[-1][0]
            start = max(min(max(sy[s].expected, before + 0.05), cand[first][1] - 0.05), before + 0.01)
            times[-1][1] = start
        else:
            start = cand[first][0]
        times.append([start, cand[last][1]])
    return times


def _without_syllables(word: dict) -> dict:
    return {k: v for k, v in word.items() if k != "syllables"}


def fit_line(
    words: list[dict], prior: list[tuple[float, float]], sung: list[tuple[float, float]], lo: float, hi: float
) -> list[dict] | None:
    """The words of a line timed by the notes `sung` within [lo, hi], each from its first syllable's start to its last
    one's end, `prior` the voted (start, end) of each; None when no note is in reach."""
    sy = _syllables(words, prior)
    cand = [(max(a, lo), min(b, hi)) for a, b in sung if b > lo and a < hi]
    cand = [n for n in cand if n[1] - n[0] >= MIN_PIECE]
    if not sy or not cand:
        return None
    times = _times(sy, cand, _match(sy, cand, prior[-1][1]))
    out = []
    for k, word in enumerate(words):
        mine = [times[s] for s in range(len(sy)) if sy[s].word == k]
        timed = {**_without_syllables(word), "start": round(mine[0][0], 3), "end": round(mine[-1][1], 3)}
        out.append({**timed, "syllables": [round(t[0], 3) for t in mine]} if len(mine) > 1 else timed)
    return out


def fit_words(lines: list[dict], voice: Voice, midi: np.ndarray, priors: list[list[tuple[float, float]]]) -> list[dict]:
    """The shown lines with their words timed by the notes, each line within REACH before its first word and LATER after
    its last, never before the line before ends nor past where the next line starts (as placed or voted); a line no
    note reaches keeps its times."""
    sung = notes(voice, midi)
    out: list[dict] = []
    for i, line in enumerate(lines):
        words = line["words"]
        if not words:
            out.append(line)
            continue
        lo = words[0]["start"] - REACH
        for before in (lines[i - 1]["words"] if i else [], out[-1]["words"] if out else []):
            lo = max(lo, before[-1]["end"] if before else lo)
        nxt = lines[i + 1]["words"] if i + 1 < len(lines) else []
        hi = min(min(nxt[0]["start"], priors[i + 1][0][0]) if nxt else np.inf, words[-1]["end"] + LATER)
        fitted = fit_line(words, priors[i], sung, lo, hi)
        out.append({**line, "words": fitted if fitted else [_without_syllables(w) for w in words]})
    return out


def vote_priors(
    lines: list[dict], second: list[dict], heard: list[dict], onsets: np.ndarray, lrc: dict[tuple[int, int], float]
) -> list[list[tuple[float, float]]]:
    """The voted (start, end) of each word of the shown lines; a word with no vote (no letter) or a vote of fewer than
    MIN_MARKS marks at the start keeps its own."""
    all_votes = line_votes(lines, second, heard, onsets, lrc)
    voted = {id(v.word): (v.start, max(v.end, v.start + 0.05)) for v in all_votes if v.marks >= MIN_MARKS}
    return [[voted.get(id(w), (w["start"], w["end"])) for w in line["words"]] for line in lines]


def _counted(problems: list[Problem]) -> int:
    # Singing with no line is not counted, as in the timing round.
    return sum(p.check != "no-text" for p in problems)


def syllable_round(
    work: str, aligned: list[dict], problems: list[Problem], write_song: Callable[[list[dict]], None]
) -> tuple[list[dict], list[Problem]]:
    """Every shown word timed by the notes and its syllables (the backing keeps its times); kept only when the song
    has no more problems than before, else written back as it was."""
    samples = vocals(work)
    voice = voice_of(samples)
    shown = split_backing(aligned)
    heard = heard_marks(work) or []
    second = second_marks(work) if heard else []
    lrc = word_times(shown, cached_synced(work), voice.onsets)
    fitted = fit_words(shown, voice, pitch(samples), vote_priors(shown, second, heard, voice.onsets, lrc))
    new = {
        id(old): word
        for line, done in zip(shown, fitted, strict=True)
        for old, word in zip(line["words"], done["words"], strict=True)
    }
    timed = [{**ln, "words": [new.get(id(w)) or _without_syllables(w) for w in ln["words"]]} for ln in aligned]
    write_song(timed)
    after = check_song(work)
    if _counted(after) <= _counted(problems):
        return timed, after
    write_song(aligned)
    return aligned, problems
