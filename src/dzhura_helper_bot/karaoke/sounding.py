"""The words against the vocal stem itself: where a sung sound begins (onsets) and where the voice sounds (voiced
frames, 10 ms each). Three report-only checks: a word lit for a flash while its sound lasts longer (`flash`), voice
inside a line with no word lit (`unlit-voice`), a word lit well after its voice began (`late-start`)."""

from dataclasses import dataclass

import librosa
import numpy as np

from dzhura_helper_bot.karaoke.align import SAMPLE_RATE
from dzhura_helper_bot.karaoke.word_syllables import SYLLABLE

MEASURES = {"flash", "unlit-voice", "late-start"}  # counted in verify.txt and check-all, too many for the owner's list
FRAME = 0.01  # seconds per frame
QUIET = -35.0  # dB under the stem's loudest frame: quieter is no voice
FLASH = 0.15  # a word lit shorter than this, while its sound lasts longer, flashes
UNLIT = 0.3  # voice this long inside a line with no word lit is reported
LATE = 0.25  # a word starting this long after its voice began is late
REACH = 0.6  # how far before a word its voice may begin
SETTLE = 0.05  # an onset this close after a word's start is that word's own first sound


@dataclass
class Voice:
    voiced: np.ndarray  # bool per frame
    onsets: np.ndarray  # seconds, rising
    frame: float = FRAME

    def index(self, t: float) -> int:
        return min(max(round(t / self.frame), 0), len(self.voiced))


def voiced_share(voice: Voice, start: float, end: float) -> float:
    """The share of voiced frames in [start, end] (seconds); 0 for an empty span."""
    frames = voice.voiced[voice.index(start) : voice.index(end)]
    return float(frames.mean()) if len(frames) else 0.0


def vowels(text: str) -> int:
    """How many syllables a word has, by its vowels."""
    return len(SYLLABLE.findall(text.lower()))


def voice_of(samples: np.ndarray) -> Voice:
    """The voice of a vocal stem decoded at SAMPLE_RATE: onsets by onset strength (backtracked to where the sound
    starts rising), voiced frames by loudness."""
    flux, level = voice_frames(samples)
    return voice_from(flux, level)


def voice_frames(samples: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Per frame, the onset strength scaled to 0-1 and the loudness as a share of the loudest frame, over the whole
    stem: a snapshot keeps a stretch of these and gets the same voice from it."""
    hop = round(SAMPLE_RATE * FRAME)
    strength = librosa.onset.onset_strength(y=samples, sr=SAMPLE_RATE, hop_length=hop)
    rms = librosa.feature.rms(y=samples, frame_length=4 * hop, hop_length=hop)[0]
    span, peak = float(np.ptp(strength)) if len(strength) else 0.0, float(rms.max()) if len(rms) else 0.0
    flux = (strength - strength.min()) / span if span > 0 else np.zeros_like(strength)
    return flux, rms / peak if peak > 0 else np.zeros_like(rms)


def voice_from(flux: np.ndarray, level: np.ndarray) -> Voice:
    """The voice from the frames of `voice_frames`."""
    hop = round(SAMPLE_RATE * FRAME)
    onsets = librosa.onset.onset_detect(
        onset_envelope=flux, sr=SAMPLE_RATE, hop_length=hop, backtrack=True, units="time", normalize=False
    )
    return Voice(20 * np.log10(np.maximum(level, 1e-10)) > QUIET, np.asarray(onsets))


def _sound_end(voice: Voice, start: float, syllables: int) -> float:
    """Where a word's sound ends: at the onset of the sound after its last syllable, or where the voice stops."""
    i = voice.index(start)
    near = np.flatnonzero(voice.voiced[i : voice.index(start + SETTLE * 2)])
    if not _sounds(voice, start):
        return start
    run = voice.voiced[i + int(near[0]) :]
    quiet = np.flatnonzero(~run)
    voice_end = (i + int(near[0]) + (int(quiet[0]) if len(quiet) else len(run))) * voice.frame
    after = voice.onsets[voice.onsets > start + SETTLE]
    return min(voice_end, float(after[syllables - 1])) if len(after) >= syllables else voice_end


def flashes(lines: list[dict], voice: Voice) -> list[tuple[float, str]]:
    """Words lit shorter than FLASH while the voice sounds their syllables for FLASH or longer. A word with no vowel
    right after a word is sung on that word's vowel («ми з»), so it counts as lit with it."""
    found = []
    for line in lines:
        words = line["words"]
        for k, w in enumerate(words):
            tail = words[k + 1] if k + 1 < len(words) and not vowels(words[k + 1]["text"]) else None
            lit = (tail["end"] if tail and tail["start"] <= w["end"] else w["end"]) - w["start"]
            if lit >= FLASH:
                continue
            sound = _sound_end(voice, w["start"], max(vowels(w["text"]), 1)) - w["start"]
            if sound >= FLASH:
                found.append((w["start"], f"«{w['text']}» lit {lit:.2f} s, its sound lasts {sound:.2f} s"))
    return found


def unlit(lines: list[dict], voice: Voice) -> list[tuple[float, str]]:
    """Voice of UNLIT or longer inside a line's span (its first word's start to its last word's end) with no word lit.
    Voice between lines is left: an ad-lib the lyrics lack stays unlit."""
    found = []
    for line in lines:
        words = line["words"]
        if not words:
            continue
        first, last = voice.index(words[0]["start"]), voice.index(words[-1]["end"])
        free = voice.voiced[first:last].copy()
        for w in words:
            free[max(voice.index(w["start"]) - first, 0) : max(voice.index(w["end"]) - first, 0)] = False
        for start, end in _runs(free):
            if (end - start) * voice.frame < UNLIT:
                continue
            at = (first + start) * voice.frame
            after = next((w["text"] for w in words if w["start"] >= (first + end) * voice.frame - voice.frame), "")
            found.append((at, f"voice {(end - start) * voice.frame:.1f} s with no word lit before «{after}»"))
    return found


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """The (start, end) frames of each run of True."""
    edges = np.flatnonzero(np.diff(np.concatenate([[0], mask.astype(np.int8), [0]])))
    return list(zip(edges[::2].tolist(), edges[1::2].tolist(), strict=True))


def late_starts(lines: list[dict], voice: Voice) -> list[tuple[float, str]]:
    """Words starting over LATE after their voice began: the first voiced onset since the word before ended (at most
    REACH before the word)."""
    found = []
    previous_end = float("-inf")
    for w in (w for line in lines for w in line["words"]):
        start = w["start"]
        lo = max(previous_end - SETTLE, start - REACH)
        previous_end = w["end"]
        before = voice.onsets[(voice.onsets >= lo) & (voice.onsets <= start)]
        if not len(before) or start - before[0] <= LATE:
            continue
        if _sounds(voice, float(before[0])):
            found.append((start, f"«{w['text']}» starts {start - before[0]:.2f} s after its voice begins"))
    return found


def _sounds(voice: Voice, at: float) -> bool:
    """Whether the voice sounds right after `at` (an onset of a breath or a click has no voiced frame after it)."""
    return bool(voice.voiced[voice.index(at) : voice.index(at + SETTLE * 2)].any())


def voice_problems(lines: list[dict], voice: Voice) -> list[tuple[str, float, str]]:
    """The three checks on the shown lines (no backing) against the voice of the vocal stem, as (check, song time,
    text)."""
    return [
        *(("flash", at, text) for at, text in flashes(lines, voice)),
        *(("unlit-voice", at, text) for at, text in unlit(lines, voice)),
        *(("late-start", at, text) for at, text in late_starts(lines, voice)),
    ]
