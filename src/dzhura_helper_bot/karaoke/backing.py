"""The music-only mix with the song's voice kept wherever no lyric line is sung: backing vocals, shouts, intros.
And the test mix with the voice kept only over the bracketed backing (the «Karaoke + Backing» version).

Parts of a line in round brackets, «Яблуко (Яблуко)», are backing: hidden on screen, and heard in the mix where the voice sings them.
"""

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from dzhura_helper_bot.karaoke.align import BREAK, voiced_frames

LEAD = 0.6  # seconds before a line's first word where the voice is cut
TAIL = 0.2  # seconds after its last word
MIN_GAP = 1.0  # a gap between two cut spans shorter than this is cut too
MAX_UNTEXTED = 8.0  # a voice outside the lyrics longer than this is not backing: it is cut and reported
FADE = 0.15  # seconds of the box that smooths the gate
# True: the Karaoke version keeps the song's voice where no shown line is sung (and the voiced bracketed backing)
BACKING_VOCALS = False


@dataclass
class Mix:
    path: str
    kept: float  # seconds of voice left in the mix
    cut: list[tuple[float, float]]  # voice outside the lyrics cut for being too long (song time)


def _groups(words: list[dict]) -> list[list[dict]]:
    """The words in round brackets, one list per bracket group, in order."""
    groups: list[list[dict]] = []
    depth = 0
    for w in words:
        opens, closes = w["text"].count("("), w["text"].count(")")
        if depth or opens:
            if not depth:
                groups.append([])
            groups[-1].append(w)
        depth = max(0, depth + opens - closes)
    return groups


def shown_text(text: str) -> str:
    """A lyric line without its round-bracket groups, whitespace tidied; empty for a line that is all backing."""
    depth, kept = 0, []
    for ch in text:
        depth = max(0, depth + (ch == "(") - (ch == ")"))
        if depth == 0 and ch != ")":
            kept.append(ch)
    return " ".join("".join(kept).split())


def split_backing(aligned: list[dict]) -> list[dict]:
    """The lines with the words in round brackets moved out of "words" into "backing" ({"text", "start", "end"} each),
    and out of "text". A line that is all backing is dropped and its words go to the line before it (the one after it
    when it is the first). A song that is all backing is returned as it is. Lines already split stay as they are."""
    parts = []
    for line in aligned:
        hidden = {id(w) for g in _groups(line["words"]) for w in g}
        moved = [{k: w[k] for k in ("text", "start", "end")} for w in line["words"] if id(w) in hidden]
        parts.append((line, [w for w in line["words"] if id(w) not in hidden], moved))
    if not any(shown for _, shown, _ in parts):
        return aligned
    out: list[dict] = []
    pending: list[dict] = []  # backing of first lines that are all backing, for the first line shown
    for line, shown, moved in parts:
        if not shown and out:
            out[-1]["backing"] = sorted([*out[-1].get("backing", []), *moved], key=lambda w: w["start"])
        elif not shown:
            pending += moved
        else:
            kept = {**line, "text": shown_text(line["text"]), "words": shown}
            backing = sorted([*pending, *line.get("backing", []), *moved], key=lambda w: w["start"])
            pending = []
            out.append({**kept, "backing": backing} if backing else kept)
    return out


def backing_spans(lines: list[dict]) -> list[tuple[float, float]]:
    """(start, end) of each bracket group of backing, song time."""
    return [(g[0]["start"], g[-1]["end"]) for line in lines for g in _groups(line.get("backing", []))]


def _mask(spans: list[tuple[float, float]], frames: int, fps: int) -> np.ndarray:
    """Frames touched by the (start, end) second spans."""
    mask = np.zeros(frames, dtype=bool)
    for start, end in spans:
        mask[max(0, math.floor(start * fps)) : math.ceil(end * fps)] = True
    return mask


def _closed(lines: list[dict], frames: int, fps: int) -> np.ndarray:
    """Frames where the voice is cut: around each line, with the gaps shorter than MIN_GAP between lines closed."""
    spans: list[list[float]] = []
    for line in sorted(lines, key=lambda l: l["words"][0]["start"]):
        start, end = line["words"][0]["start"] - LEAD, line["words"][-1]["end"] + TAIL
        if spans and start - spans[-1][1] < MIN_GAP:
            spans[-1][1] = max(spans[-1][1], end)
        else:
            spans.append([start, end])
    return _mask([(start, end) for start, end in spans], frames, fps)


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """(first, end) frame of each run of true."""
    edges = np.diff(np.concatenate([[0], mask.astype(np.int8), [0]]))
    return list(zip(np.flatnonzero(edges == 1).tolist(), np.flatnonzero(edges == -1).tolist(), strict=True))


def _backing_mask(lines: list[dict], frames: int, fps: int) -> np.ndarray:
    """Frames of the bracket groups, less those on a shown word or within FADE / 2 of one (the smoothing of the gate
    would leak into the word)."""
    shown = _mask([(w["start"], w["end"]) for line in lines for w in line["words"]], frames, fps)
    near = shown.copy()
    for k in range(1, math.ceil(FADE / 2 * fps) + 1):
        near[k:] |= shown[:-k]
        near[:-k] |= shown[k:]
    return _mask(backing_spans(lines), frames, fps) & ~near


def gate_frames(lines: list[dict], voiced: np.ndarray, fps: int = 20) -> tuple[np.ndarray, list[tuple[float, float]]]:
    """Whether the voice stays in each frame, and the (start, end) seconds of each voice cut for being too long.

    The voice goes where a line is sung. Elsewhere it stays, unless one stretch of it, silences up to BREAK
    included, is longer than MAX_UNTEXTED: that is a verse the lyrics lack, not backing. A backing group (the lines'
    "backing") keeps the voice wherever it sings, even inside the cut around a line, but never over a shown word nor
    within FADE / 2 of one (the smoothing of the gate would leak into the word); it is texted, so it is never cut and
    a run is not added up across it.
    """
    closed = _closed(lines, len(voiced), fps)
    backing = _backing_mask(lines, len(voiced), fps)
    texted = closed | backing
    open_ = voiced & ~texted
    runs: list[list[int]] = []
    for first, end in _runs(open_):
        if runs and (first - runs[-1][1]) / fps <= BREAK and not texted[runs[-1][1] : first].any():
            runs[-1][1] = end
        else:
            runs.append([first, end])
    cut = []
    for first, end in runs:
        if (end - first) / fps > MAX_UNTEXTED:
            open_[first:end] = False
            cut.append((first / fps, end / fps))
    return open_ | (voiced & backing), cut


def _fit(samples: np.ndarray, length: int) -> np.ndarray:
    """Padded with silence or trimmed to `length` samples."""
    if len(samples) >= length:
        return samples[:length]
    return np.pad(samples, [(0, length - len(samples))] + [(0, 0)] * (samples.ndim - 1))


def _smooth(gate: np.ndarray, width: int) -> np.ndarray:
    """A box average of `width` samples, so the gate has no step."""
    padded = np.pad(gate, (width // 2, (width - 1) // 2), mode="edge")
    return np.convolve(padded, np.ones(width) / width, mode="valid")


def _write_gated(path: Path, vocals_wav: str, music_wav: str, gate_of) -> np.ndarray:
    """Writes the music plus the voice where `gate_of(voiced frames)` is true (1/20 s frames), the gate smoothed;
    returns that gate."""
    info = sf.info(music_wav)
    music, _ = sf.read(music_wav, always_2d=True)
    vocals, _ = sf.read(vocals_wav, always_2d=True)
    vocals = _fit(vocals, len(music))
    open_ = gate_of(voiced_frames(vocals.mean(axis=1), info.samplerate))
    gate = np.repeat(open_, info.samplerate // 20).astype(float)
    gate = _smooth(_fit(gate, len(music)), max(1, round(FADE * info.samplerate)))
    sf.write(path, music + vocals * gate[:, None], info.samplerate, subtype=info.subtype)
    return open_


def mix_backing(work: str, lines: list[dict], vocals_wav: str, music_wav: str) -> Mix:
    """Writes <work>/stems/karaoke.wav: the music, plus the voice wherever the lyrics do not have it."""
    cut: list[tuple[float, float]] = []

    def gate_of(voiced: np.ndarray) -> np.ndarray:
        open_, found = gate_frames(lines, voiced)
        cut.extend(found)
        return open_

    path = Path(work) / "stems" / "karaoke.wav"
    open_ = _write_gated(path, vocals_wav, music_wav, gate_of)
    return Mix(path=str(path), kept=float(open_.sum()) / 20, cut=cut)


def mix_brackets(work: str, lines: list[dict], vocals_wav: str, music_wav: str) -> str | None:
    """Writes <work>/stems/brackets.wav: the music, plus the voice only where it sings a bracket group (the hidden
    backing); None for a song with no brackets."""
    if not backing_spans(lines):
        return None
    path = Path(work) / "stems" / "brackets.wav"
    _write_gated(path, vocals_wav, music_wav, lambda voiced: voiced & _backing_mask(lines, len(voiced), 20))
    return str(path)
