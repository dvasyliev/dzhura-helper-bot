"""Sung-sound lines that end before their voice does. ШОВКОВИЦЯ 3:00: the last two «Ой, йо-йо-йой», which no model
hears, were lit in 1.25 s (180.8-182.0) while the voice sang them on to 184.2; only the voice says where they are. At
0:35 and 0:40 Whisper hears where they begin, but «йо-йо-йой» ended 1.2 s before its voice."""

import numpy as np

from dzhura_helper_bot.karaoke.agree import HUM_GAP, WORD_TIME, heard_hums, place_hums
from dzhura_helper_bot.karaoke.align import is_hum

SNAP = 0.4  # seconds: a word laid over the voice starts at a silence this near instead
# seconds: the most a line Whisper hears is lit on past its end; a longer voice sings a sound the lyrics lack
# (ШОВКОВИЦЯ 2:38: a new «Ой» 3.5 s on)
HEARD_TAIL = 2.0


def _voice_end(voiced: np.ndarray, at: float) -> float:
    """Where the voice (1/20 s frames) sounding on from `at` stops for over HUM_GAP."""
    last = i = int(at * 20)
    while i < len(voiced) and i - last <= HUM_GAP * 20:
        if voiced[i]:
            last = i
        i += 1
    return (last + 1) / 20


def hums_early(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> dict[int, float]:
    """Each sung-sound line whose voice sounds on over WORD_TIME after it ends (at most HEARD_TAIL for one Whisper
    hears, heard_hums), with no line after it inside that voice: index → where that voice ends."""
    found = heard_hums(lines, heard)
    early = {}
    for k, ln in enumerate(lines):
        if not is_hum(ln["words"]):
            continue
        end = _voice_end(voiced, ln["words"][-1]["end"])
        tail = end - ln["words"][-1]["end"]
        nxt = lines[k + 1]["words"][0]["start"] if k + 1 < len(lines) else None
        if WORD_TIME < tail <= (HEARD_TAIL if k in found else tail) and (nxt is None or nxt >= end):
            early[k] = end
    return early


def _lay(lines: list[dict], frames: np.ndarray) -> list[dict]:
    """The lines' words laid one after another over the voiced frames, each by its length, a word's start moved to
    where the voice comes back after a silence when that is within SNAP."""
    words = [w for ln in lines for w in ln["words"]]
    sizes = [len(w["text"]) for w in words]
    bounds = [round(x) for x in np.cumsum([0, *sizes]) / sum(sizes) * len(frames)]
    resumes = np.flatnonzero(np.diff(frames) > 1) + 1  # where the voice comes back after a silence
    for m in range(1, len(words)):
        at = int(frames[min(bounds[m], len(frames) - 1)])
        near = [int(c) for c in resumes if bounds[m - 1] < c < bounds[m + 1] and abs(frames[c] - at) <= SNAP * 20]
        if near:
            bounds[m] = min(near, key=lambda c: abs(frames[c] - at))
        bounds[m] = max(bounds[m], bounds[m - 1] + 1)
    laid = iter(
        {**w, "start": round(float(frames[a]) / 20, 3), "end": round(float(frames[b - 1] + 1) / 20, 3)}
        for w, a, b in zip(words, bounds, bounds[1:], strict=True)
    )
    return [{**ln, "words": [next(laid) for _ in ln["words"]]} for ln in lines]


def end_hums_at_voice(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> list[dict]:
    """Each early sung-sound line (hums_early), with the sung-sound lines before it whose voice runs on into it, laid
    over that voice from where the first of them starts to where the voice ends. One Whisper hears (heard_hums) keeps
    its words where they are, only its last word ends with the voice. `lines` itself when none."""
    out = list(lines)
    found = heard_hums(lines, heard)
    for k, end in hums_early(lines, heard, voiced).items():
        if k in found:
            *rest, last = lines[k]["words"]
            out[k] = {**lines[k], "words": [*rest, {**last, "end": round(end, 3)}]}
            continue
        i = k
        while i and i - 1 not in found and is_hum(lines[i - 1]["words"]):
            if _voice_end(voiced, lines[i - 1]["words"][0]["start"]) < lines[i]["words"][0]["start"]:
                break
            i -= 1
        frames = np.flatnonzero(voiced[int(lines[i]["words"][0]["start"] * 20) : int(end * 20)])
        frames += int(lines[i]["words"][0]["start"] * 20)
        if len(frames) > sum(len(ln["words"]) for ln in lines[i : k + 1]):
            out[i : k + 1] = _lay(lines[i : k + 1], frames)
    return lines if out == lines else out


def place_voice_hums(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> list[dict]:
    """place_hums, then each sung-sound line that ends before its voice laid over it (end_hums_at_voice)."""
    return end_hums_at_voice(place_hums(lines, heard, voiced), heard, voiced)


def end_adlib_hums(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> list[dict]:
    """end_hums_at_voice for the ad-lib lines alone, which the ad-lib round lays from Whisper's words after the timing
    round (ШОВКОВИЦЯ 1:34: a backing «Ой, йо-йо-йой» lit to 95.5, sung to 96.25). `lines` itself when none moves."""
    laid = end_hums_at_voice(lines, heard, voiced)
    out = [new if old.get("adlib") else old for old, new in zip(lines, laid, strict=True)]
    return lines if out == lines else out


def early_notes(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> list[tuple[float, str]]:
    """(start, note) of each early sung-sound line (hums_early)."""
    return [
        (
            lines[k]["words"][0]["start"],
            f"«{lines[k]['text']}» ends at {lines[k]['words'][-1]['end']:.2f}, its voice goes on to {end:.2f}",
        )
        for k, end in hums_early(lines, heard, voiced).items()
    ]
