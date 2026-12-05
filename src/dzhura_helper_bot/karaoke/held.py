"""Held notes: a sung sound lasts as long as its note is held. ШОВКОВИЦЯ: each «Ой» of «Ой, йо-йо-йой» is one note
held 1.6-1.9 s, and «йо-йо-йой» begins where the pitch leaves it; the aligners ended «Ой» after 0.6-0.8 s."""

import numpy as np
from swift_f0 import FRAME_PERIOD, SwiftF0

from dzhura_helper_bot.karaoke.agree import WORD_TIME, hums_late, hums_off
from dzhura_helper_bot.karaoke.align import SAMPLE_RATE, is_hum, lead, voiced_frames
from dzhura_helper_bot.karaoke.hums import early_notes

CONFIDENT = 0.5  # SwiftF0's confidence that a voice sounds in a frame
STEADY = 0.8  # semitones: a held note stays this near its middle
HELD = 1.0  # seconds: a note held this long is a held sound
NOTE_TIME = 0.2  # a word's end or start this far from the end of its held note is off it
REST = 0.3  # seconds of the line left after the held note, for its other words


def pitch(samples: np.ndarray) -> np.ndarray:
    """The voice's pitch (`samples` at SAMPLE_RATE) in semitones, as MIDI numbers, per FRAME_PERIOD; NaN where no
    one sings."""
    found = SwiftF0().detect(samples, SAMPLE_RATE)
    midi = 69 + 12 * np.log2(np.maximum(found.pitch_hz, 1.0) / 440)
    return np.where(found.confidence >= CONFIDENT, midi, np.nan)


def held_notes(midi: np.ndarray, offset: float = 0.0) -> list[tuple[float, float]]:
    """(start, end) of each note held HELD s or longer: frames of voice each within STEADY semitones of the middle of
    the frames before it. `offset` is the time of the first frame."""
    notes: list[tuple[float, float]] = []
    run: list[int] = []
    for i, m in enumerate([*midi, np.nan]):
        if run and (np.isnan(m) or abs(m - np.median(midi[run])) > STEADY):
            if len(run) * FRAME_PERIOD >= HELD:
                notes.append((offset + run[0] * FRAME_PERIOD, offset + (run[-1] + 1) * FRAME_PERIOD))
            run = []
        if not np.isnan(m):
            run.append(i)
    return notes


def sung_on(lines: list[dict], held: list[tuple[float, float]]) -> dict[int, tuple[float, float]]:
    """Line index → the held note (start, end) the first word of each sung-sound line («Ой, йо-йо-йой») is sung on:
    from where the line before ends it is still held HELD s, and it leaves REST s of the line for its other words.
    Teresa & Maria 2:39: a note held under the line before and 0.2 s into «У-у-у» is not that vocalise's note."""
    found = {}
    for k, ln in enumerate(lines):
        words = lead(ln)["words"]
        if len(words) < 2 or not is_hum(words):
            continue
        after = lines[k - 1]["words"][-1]["end"] if k else 0.0
        for begin, end in held:
            start = max(begin, after)
            if (
                end - start >= HELD
                and start < words[0]["end"]
                and end > words[0]["start"]
                and end + REST < words[-1]["end"]
            ):
                found[k] = (start, end)
                break
    return found


def held_hums(lines: list[dict], held: list[tuple[float, float]]) -> dict[int, tuple[float, float]]:
    """Each line of sung_on whose first word ends or second begins over NOTE_TIME off its note's end, or begins over
    WORD_TIME inside it: line index → that note."""
    found = {}
    for k, (start, end) in sung_on(lines, held).items():
        first, second = lead(lines[k])["words"][:2]
        off = abs(first["end"] - end) > NOTE_TIME or abs(second["start"] - end) > NOTE_TIME
        if off or first["start"] - start > WORD_TIME:
            found[k] = (start, end)
    return found


def fit_held_hums(lines: list[dict], held: list[tuple[float, float]]) -> list[dict]:
    """Each line of held_hums with its first word over its held note (from where the note starts, when the word began
    over WORD_TIME inside it) and its second word from where the note ends. `lines` itself when none."""
    out = list(lines)
    for k, (start, end) in held_hums(lines, held).items():
        words = [dict(w) for w in lines[k]["words"]]
        if words[0]["start"] - start > WORD_TIME:
            words[0]["start"] = start
        words[0]["end"] = words[1]["start"] = end
        out[k] = {**lines[k], "words": words}
    return out if out != lines else lines


def voice_notes(lines: list[dict], heard: list[dict], samples: np.ndarray) -> list[tuple[str, float, str]]:
    """(check, time, note) of each sung-sound line lit off the vocalise Whisper hears (hum-time, agree.hums_off; not for
    a line on a held note, which times it better), late inside its voice (hum-time, agree.hums_late) or ending long
    before it (hum-time, hums.hums_early), or with its first word off its held note (held-note, held_hums). `lines` without backing, `samples` the vocal stem."""
    held = held_notes(pitch(samples))
    notes = [("hum-time", at, note) for at, note in hums_off(lines, heard, sung_on(lines, held))]
    voiced = voiced_frames(samples, SAMPLE_RATE)
    for k, begin in hums_late(lines, heard, voiced).items():
        note = f"«{lines[k]['text']}» lit at {lines[k]['words'][0]['start']:.2f}, its voice begins at {begin:.2f}"
        notes.append(("hum-time", lines[k]["words"][0]["start"], note))
    notes += [("hum-time", at, note) for at, note in early_notes(lines, heard, voiced)]
    for k, (start, end) in held_hums(lines, held).items():
        first, second = lines[k]["words"][:2]
        note = (
            f"«{first['text']}» of «{lines[k]['text']}» lit {first['start']:.2f}-{first['end']:.2f} and "
            f"«{second['text']}» from {second['start']:.2f}, its note held {start:.2f}-{end:.2f}"
        )
        notes.append(("held-note", first["start"], note))
    return notes
