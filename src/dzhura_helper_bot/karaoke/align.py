"""Word timings for known lyrics on the vocal stem (ctc-forced-aligner, MMS model, romanized text)."""

import math
import re
import sys
from dataclasses import dataclass
from typing import Any

import numpy as np

from dzhura_helper_bot.karaoke.lyrics import Line

ALIGNER_LANGUAGE = {"uk": "ukr", "ru": "rus", "en": "eng"}
MAX_DRIFT = 1.0  # a line further than this from the LRC timing (after the clip's offset) is re-aligned
LOST = (
    2.0  # a re-aligned line still this far off (a hum, «uh-huh»: no speech for the model) goes on the voice heard there
)
UNHEARD = -1.0  # a line whose every word scores below this was not heard by the model: its place is a guess
CRAMMED = 0.5  # a line sung in less than this share of its LRC time is squeezed into the wrong place: re-aligned
PRESSED = 0.15  # a re-aligned line starting this close to its window's start was cut off by it: the full pass stays
VOICE_GAP = 0.3  # a silence longer than this ends the line's voice
BREAK = 2.0  # a silence longer than this is a break between verses: a re-aligned line does not reach past it
MIN_WORD = 0.1  # seconds a word needs at least: a narrower window between neighbours is not re-aligned into
SAMPLE_RATE = 16000  # ctc-forced-aligner's load_audio
FAST = 6.0  # words per second no one sings
MISPLACED = 0.4  # no voice this close after a word's start: the word is not where it is sung


def voiced_span(
    samples: np.ndarray, sr: int, start: float, end: float, gap: float = VOICE_GAP
) -> tuple[float, float] | None:
    """The first stretch of voice in [start, end] s, ended by a silence longer than `gap`; None for silence."""
    hop = sr // 20
    seg = samples[int(start * sr) : int(end * sr)]
    rms = np.sqrt([np.mean(seg[i : i + hop] ** 2) for i in range(0, len(seg) - hop + 1, hop)])
    if not len(rms) or rms.max() < 1e-3:
        return None
    loud = np.flatnonzero(rms > 0.2 * rms.max())
    first = last = loud[0]
    for i in loud[1:]:
        if (i - last - 1) * hop / sr > gap:
            break
        last = i
    return round(start + float(first) * hop / sr, 3), round(start + float(last + 1) * hop / sr, 3)


def voiced_frames(samples: np.ndarray, sr: int) -> np.ndarray:
    """Whether someone sings in each 1/20 s, against the song's loud parts."""
    hop = sr // 20
    frames = samples[: len(samples) // hop * hop].reshape(-1, hop)
    rms = np.sqrt((frames**2).mean(axis=1))
    return rms > 0.05 * float(np.percentile(rms, 95))


def silent_runs(lines: list[dict], samples: np.ndarray, sr: int) -> list[tuple[int, int]]:
    """(first, last) index of each run of lines that start where no one sings: placed wrong, often past the song's end."""
    voiced = voiced_frames(samples, sr)
    lost = [
        not voiced[max(0, int(l["words"][0]["start"] * 20) - 2) : int(l["words"][0]["start"] * 20) + 8].any()
        for l in lines
    ]
    runs, i = [], 0
    while i < len(lines):
        if lost[i]:
            j = i
            while j + 1 < len(lines) and lost[j + 1]:
                j += 1
            runs.append((i, j))
            i = j
        i += 1
    return runs


def voiced_regions(samples: np.ndarray, sr: int, start: float, end: float) -> list[tuple[float, float]]:
    """Stretches of voice in [start, end] s, split by silences of half a second; blips shorter than 0.4 s left out."""
    voiced = voiced_frames(samples, sr)
    regions: list[list[int]] = []
    for f in range(int(start * 20), min(int(end * 20), len(voiced))):
        if not voiced[f]:
            continue
        if regions and f - regions[-1][1] <= 10:
            regions[-1][1] = f + 1
        else:
            regions.append([f, f + 1])
    return [(a / 20, b / 20) for a, b in regions if b - a >= 8]


def trim_to_voice(words: list[dict], samples: np.ndarray, sr: int) -> list[dict]:
    """Ends each word when the voice stops: the aligner stretches the last word before a break over the silence."""
    trimmed = []
    for w in words:
        span = voiced_span(samples, sr, w["start"], w["end"])
        end = min(w["end"], span[1]) if span else w["end"]
        trimmed.append({**w, "end": max(end, round(w["start"] + 0.1, 3))})
    return trimmed


def untangle(lines: list[dict]) -> list[dict]:
    """Ends a line's last word where the next line starts, so two lines never sing at once."""
    out = [dict(l) for l in lines]
    for a, b in zip(out, out[1:], strict=False):
        last, nxt = a["words"][-1], b["words"][0]["start"]
        if last["end"] > nxt:
            a["words"] = [*a["words"][:-1], {**last, "end": round(max(nxt - 0.02, last["start"] + 0.1), 3)}]
    return out


def join_unheard_letters(lines: list[dict]) -> list[dict]:
    """A one-letter word the model did not hear before a word that starts with the same letter («З землі», sung as one
    «ззе-млі»), lit just before that word, not where the model guessed it. A lone «Я» the model missed keeps its place:
    it has a voice of its own."""
    out = []
    for line in lines:
        words = [dict(w) for w in line["words"]]
        for w, nxt in zip(words, words[1:], strict=False):
            letter, after = re.sub(r"[^\w]", "", w["text"]).lower(), re.sub(r"[^\w]", "", nxt["text"]).lower()
            heard = w.get("score") is None or w["score"] >= UNHEARD
            if len(letter) == 1 and after.startswith(letter) and not heard and nxt["start"] - MIN_WORD > w["start"]:
                w["start"], w["end"] = round(nxt["start"] - MIN_WORD, 3), nxt["start"]
        out.append({**line, "words": words})
    return out


def hold_lone_words(lines: list[dict], samples: np.ndarray, sr: int) -> list[dict]:
    """A one-word line («Боже») lasts as long as it is sung, up to the next line."""
    out = [dict(l) for l in lines]
    for k, line in enumerate(out):
        if len(line["words"]) != 1:
            continue
        w = line["words"][0]
        nxt = out[k + 1]["words"][0]["start"] if k + 1 < len(out) else w["end"] + BREAK
        regions = voiced_regions(samples, sr, w["start"] - 0.2, nxt)
        if regions and regions[0][0] <= w["start"] + 0.2 and regions[0][1] > w["end"]:
            line["words"] = [{**w, "end": round(min(regions[0][1], nxt - 0.02), 3)}]
    return out


def spread(texts: list[str], start: float, end: float) -> list[dict]:
    """Words laid over [start, end] by their length."""
    total, words, t = sum(len(x) for x in texts), [], start
    for x in texts:
        step = (end - start) * len(x) / total
        words.append({"text": x, "start": round(t, 3), "end": round(t + step, 3), "score": None})
        t += step
    return words


def is_vocalise(words: list[dict]) -> bool:
    """«У-у-у-у», «м-м», «Ооо»: one letter held, no word Whisper writes down."""
    texts = [re.sub(r"[^\w]", "", w["text"].lower()) for w in words]
    return bool(texts) and all(len(t) >= 2 and len(set(t)) == 1 for t in texts)


# Sung sounds with no words («ла-ла», «ой, йо-йо-йой», «oh»).
_SOUND = r"(?:ой|йой|йо|у|а|ла|на|е|о|oh|o|a|e|u|la|na)"
_VOCALIZATION = re.compile(rf"{_SOUND}(?:-{_SOUND})*")


def _sound(text: str) -> str:
    return re.sub(r"[^\w-]", "", text.lower()).strip("-")


def is_vocalization(words: list[dict]) -> bool:
    """Whether every word is a sung sound with no meaning."""
    return all(_VOCALIZATION.fullmatch(t) for t in map(_sound, (w["text"] for w in words)) if t)


def is_hum(words: list[dict]) -> bool:
    """A held letter (is_vocalise) or sung sounds («Ой, йо-йо-йой»): a line Whisper hears as one sound, not words."""
    return bool(words) and (is_vocalise(words) or is_vocalization(words))


def is_heard_hum(word: dict) -> bool:
    """A Whisper word that is a hum: a held letter, or sung sounds in parts («Ой-йой-йой»); a lone «Ой» may begin a line."""
    return is_vocalise([word]) or ("-" in _sound(word["text"]) and is_vocalization([word]))


def _sung(word: dict) -> int:
    """How many words' time a word takes: a held vocalise «у-у-у-у-у» one per part, like «у у у у у»."""
    return len([p for p in word["text"].split("-") if p.strip(",.!?;:")]) if is_vocalise([word]) else 1


def _pace(line: dict) -> float:
    """Words a second, a vocalise counted by its parts."""
    return sum(map(_sung, line["words"])) / max(line["words"][-1]["end"] - line["words"][0]["start"], 0.01)


def lead(line: dict) -> dict:
    """The line without the bracketed backing at its end, «Просто знай (Її голою)» as «Просто знай»: the words that
    are shown and sung in turn."""
    n = _backing_length(line["text"])
    return {**line, "words": line["words"][: len(line["words"]) - n]} if n else line


def is_squeezed(line: dict) -> bool:
    """More than two of the line's own words sung faster than anyone sings, also with its bracketed backing counted:
    an echo after the line has the voice there, so a lead pressed before it is not squeezed."""
    return all(len(l["words"]) > 2 and _pace(l) > FAST for l in (line, lead(line)))


def is_misplaced(start: float, voiced: np.ndarray) -> bool:
    """No one sings (as `voiced_frames` gives it) right at or after a word starting at `start` s."""
    a = int(start * 20)
    return not voiced[max(0, a - 2) : a + int(MISPLACED * 20)].any()


def _crammed(line: dict, voiced: np.ndarray) -> bool:
    """Squeezed, or with one of its own words where no one sings."""
    return is_squeezed(line) or any(is_misplaced(w["start"], voiced) for w in lead(line)["words"])


def _voice_between(lines: list[dict], voiced: np.ndarray, i: int, j: int) -> np.ndarray:
    """The voiced 1/20 s frames between the end of line i-1 and the start of line j+1."""
    after = math.ceil(lines[i - 1]["words"][-1]["end"] * 20) if i else 0
    before = int(lines[j + 1]["words"][0]["start"] * 20) if j + 1 < len(lines) else len(voiced)
    return np.flatnonzero(voiced[after:before]) + after


def _room(lines: list[dict], voiced: np.ndarray, i: int, j: int) -> tuple[int, int, np.ndarray] | None:
    """Lines i..j, widened towards the slower neighbour until the voice between their neighbours fits their words at
    FAST a second; None when even the whole song does not."""
    while True:
        frames = _voice_between(lines, voiced, i, j)
        if len(frames) / 20 * FAST >= sum(len(lines[k]["words"]) for k in range(i, j + 1)):
            return i, j, frames
        sides = [k for k in (i - 1, j + 1) if 0 <= k < len(lines)]
        if not sides:
            return None
        k = min(sides, key=lambda k: _pace(lines[k]))
        i, j = min(i, k), max(j, k)


def _lay(lines: list[dict], frames: np.ndarray) -> list[dict]:
    """The lines' words laid one after another over the voiced frames, each by its length."""
    texts = [w["text"] for line in lines for w in line["words"]]
    bounds = np.cumsum([0, *map(len, texts)]) / sum(map(len, texts)) * len(frames)
    k, hi, out = 0, 0, []
    for line in lines:
        words = []
        for w in line["words"]:
            lo = min(max(int(bounds[k]), hi), len(frames) - 1)  # after the previous word: short words share no frame
            hi = min(max(int(bounds[k + 1]), lo + 1), len(frames))
            words.append({**w, "start": round(frames[lo] / 20, 3), "end": round((frames[hi - 1] + 1) / 20, 3)})
            k += 1
        out.append({**line, "words": words})
    return out


def spread_crammed(lines: list[dict], voiced: np.ndarray) -> list[dict]:
    """Each run of lines sung too fast or off the voice (as `voiced_frames` gives it) gets its words laid over the voice
    between its neighbours, the run widened towards the slower neighbour until that voice has room for them. Bracketed
    backing at a line's end is sung over the lead, so only the lines' `lead` words are laid; a spread line's backing is
    laid after it again, up to the next line or where the voice ends."""
    backing = [_backing_length(l["text"]) for l in lines]
    out = [lead(l) for l in lines]
    laid = [0] * len(out)
    moved = [False] * len(out)
    i = 0
    while i < len(out):
        if not _crammed(lines[i], voiced):
            i += 1
            continue
        j = i
        while j + 1 < len(out) and _crammed(lines[j + 1], voiced):
            j += 1
        # No model hears a held letter, so a vocalise next to the run is placed by guess too: it is laid with the run.
        while i and is_vocalise(lead(lines[i - 1])["words"]):
            i -= 1
        while j + 1 < len(out) and is_vocalise(lead(lines[j + 1])["words"]):
            j += 1
        room = _room(out, voiced, i, j)
        if room:
            i, j, frames = room
            out[i : j + 1] = _lay(out[i : j + 1], frames)
            laid[i : j + 1] = backing[i : j + 1]
            moved[i : j + 1] = [True] * (j + 1 - i)
        i = j + 1
    out = [line if m else kept for line, kept, m in zip(out, lines, moved, strict=True)]
    _add_backing(out, laid, (np.flatnonzero(voiced)[-1] + 1) / 20 if voiced.any() else len(voiced) / 20)
    return out


@dataclass
class _Clip:
    """The vocal stem as the aligner sees it: its emissions, tokenizer, frame length and raw samples."""

    emissions: Any
    tokenizer: Any
    stride: float
    language: str
    samples: np.ndarray

    @property
    def frame(self) -> float:
        """Seconds per emission frame."""
        return self.stride / 1000

    @property
    def frames(self) -> int:
        return self.emissions.shape[0]

    def words_in(self, text: str, first: int, last: int, star: str) -> list[dict] | None:
        """Word timings of `text` over emission frames [first, last), in seconds of the clip; None when the window is
        too short for the text."""
        from ctc_forced_aligner import get_alignments, get_spans, postprocess_results, preprocess_text

        tokens, chunks = preprocess_text(
            text, romanize=True, language=self.language, split_size="word", star_frequency=star
        )
        if last - first < 2 * len(" ".join(tokens).split()):  # the aligner crashes the process on a window this short
            return None
        segments, scores, blank = get_alignments(self.emissions[first:last], tokens, self.tokenizer)
        results = postprocess_results(chunks, get_spans(tokens, segments, blank), self.stride, scores)
        shift = first * self.frame
        return [
            {
                "text": r["text"],
                "start": round(r["start"] + shift, 3),
                "end": round(r["end"] + shift, 3),
                "score": round(r["score"], 3),
            }
            for r in results
        ]


def _load_clip(vocals_wav: str, language: str) -> _Clip:
    """Runs the alignment model over the vocal stem."""
    import torch
    from ctc_forced_aligner import generate_emissions, load_alignment_model, load_audio

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model, tokenizer = load_alignment_model(device, dtype=torch.float32)
    audio = load_audio(vocals_wav, model.dtype, model.device)
    emissions, stride = generate_emissions(model, audio, batch_size=4)
    return _Clip(emissions, tokenizer, stride, ALIGNER_LANGUAGE[language], audio.float().cpu().numpy())


def _backing_length(text: str) -> int:
    """How many words at the end of a line «Просто знай (Її голою)» or «Яблуко (Яблуко)» are its backing in brackets;
    0 for a line with none, or one that is all backing."""
    m = re.fullmatch(r"(.*?)\s*\(([^()]*)\)", text.strip())
    return len(text.split()) - len(m.group(1).split()) if m and m.group(1) else 0


def _add_backing(aligned: list[dict], backing: list[int], end: float) -> None:
    """Lays each line's backing words between its last word and the next line; when the aligner stretched that word up
    to the next line, the backing takes the word's second half."""
    for k, (line, n) in enumerate(zip(aligned, backing, strict=True)):
        if not n:
            continue
        nxt = aligned[k + 1]["words"][0]["start"] if k + 1 < len(aligned) else end
        *words, last = line["words"]
        start = last["end"]
        if nxt - start < MIN_WORD * n:
            start = round((last["start"] + nxt) / 2, 3)
            last = {**last, "end": start}
        line["words"] = [*words, last, *spread(line["text"].split()[-n:], start, nxt - 0.02)]


def _one_pass(clip: _Clip, lines: list[Line], left_out: list[int]) -> list[dict]:
    """The lyrics without each line's last `left_out` words aligned in one go over the clip up to where the voice ends,
    cut back into lines: given the silence after the song, the aligner stretches the last words over it and puts the
    ones it cannot place at its end."""
    sung = np.flatnonzero(voiced_frames(clip.samples, SAMPLE_RATE))
    last = min(int((sung[-1] + 1) / 20 / clip.frame), clip.frames) if len(sung) else clip.frames
    texts = [l["text"].split()[: len(l["text"].split()) - n] for l, n in zip(lines, left_out, strict=True)]
    text = " ".join(w for line in texts for w in line)
    words = clip.words_in(text, 0, last, "segment")
    if words is None and last < clip.frames:  # the voice heard ends too early for the words (a quiet outro)
        words = clip.words_in(text, 0, clip.frames, "segment")
    if words is None:
        raise ValueError("The lyrics are too long for the clip.")
    aligned, k = [], 0
    for line, line_words in zip(lines, texts, strict=True):
        aligned.append({"text": line["text"], "words": words[k : k + len(line_words)]})
        k += len(line_words)
    return aligned


def _full_pass(clip: _Clip, lines: list[Line]) -> list[dict]:
    """All lyrics aligned in one go. A song with backing in brackets at the end of a line «Просто знай (Її голою)» is
    also aligned with it left out, and the backing laid after its line: backing sung too softly for the model makes the
    lines around it slide. The way in which the model hears the words of those lines better wins."""
    aligned = _one_pass(clip, lines, [0] * len(lines))
    backing = [_backing_length(l["text"]) for l in lines]
    if not any(backing):
        return aligned
    without = _one_pass(clip, lines, backing)

    def lead_words_heard(lines: list[dict]) -> float:
        return sum(
            w["score"]
            for line, n in zip(lines, backing, strict=True)
            if n
            for w in line["words"][: len(line["text"].split()) - n]
        )

    if lead_words_heard(without) <= lead_words_heard(aligned):
        return aligned
    _add_backing(without, backing, min(clip.frames * clip.frame, without[-1]["words"][-1]["end"] + BREAK))
    return without


def _realign_line(clip: _Clip, aligned: list[dict], lines: list[Line], i: int, offset: float) -> None:
    """Aligns line `i` again inside its LRC window when it is drifted or crammed; puts it on the voice if still lost,
    or still drifted and not heard by the model."""
    a, l = aligned[i], lines[i]
    if l["lrc_start"] is None:  # a line LRCLIB's lyrics do not have: the full pass's timing stays
        return
    following = lines[i + 1]["lrc_start"] if i + 1 < len(lines) else None
    next_lrc = following or l["lrc_start"] + 11
    drifted = abs(a["words"][0]["start"] - l["lrc_start"] - offset) > MAX_DRIFT
    # an untimed line after this one shares its stretch, so the line's span says nothing about being crammed
    crammed = following is not None or i + 1 == len(lines)
    crammed = crammed and a["words"][-1]["end"] - a["words"][0]["start"] < CRAMMED * (next_lrc - l["lrc_start"])
    if not (drifted or crammed):
        return
    # not before the previous line's last word has had a moment: windows of neighbours overlap
    after_previous = aligned[i - 1]["words"][-1]["start"] + 0.3 if i else 0.0
    first = max(0, int(max(l["lrc_start"] + offset - 1.0, after_previous) / clip.frame))
    window_end = next_lrc + offset + 0.5
    sung = voiced_span(clip.samples, SAMPLE_RATE, first * clip.frame, window_end, BREAK)
    last = min(int(((sung[1] + 0.3) if sung else window_end) / clip.frame), clip.frames)
    if last - first < 10:  # the line falls past the end of a shorter clip: keep the full pass's timing
        return
    words = clip.words_in(l["text"], first, last, "edges")
    if words is None:  # the window is too short for the line: keep the full pass's timing
        return
    drift = abs(words[0]["start"] - l["lrc_start"] - offset)
    unheard = MAX_DRIFT < drift <= LOST and max(w["score"] for w in words) < UNHEARD
    # pressed against the window's start (a second before the LRC time, or the previous line's end): the line is sung
    # earlier or the window cut into the line before, and the full pass's timing is the better guess
    if words[0]["start"] - first * clip.frame < PRESSED and not (drift > LOST or unheard):
        return
    a["words"] = words
    print(f"re-aligned: {l['text']}", file=sys.stderr)
    if drift > LOST or unheard:
        start = l["lrc_start"] + offset - 0.5
        if unheard and i:  # the voice before it is the previous line's
            start = max(start, aligned[i - 1]["words"][-1]["end"])
        span = voiced_span(clip.samples, SAMPLE_RATE, start, next_lrc + offset)
        if span:
            a["words"] = spread([w["text"] for w in a["words"]], *span)
            print(f"placed on the voice: {l['text']}", file=sys.stderr)


def _realign_by_lrc(clip: _Clip, aligned: list[dict], lines: list[Line]) -> None:
    """Re-aligns the lines that are far from the LRC timing, once the clip's own offset is allowed for."""
    drifts = sorted(
        a["words"][0]["start"] - l["lrc_start"]
        for a, l in zip(aligned, lines, strict=True)
        if l["lrc_start"] is not None
    )
    offset = drifts[len(drifts) // 2]  # the clip's intro may be longer or shorter than the album's
    for i in range(len(lines)):
        _realign_line(clip, aligned, lines, i, offset)


def _realign_run(clip: _Clip, aligned: list[dict], i: int, j: int) -> None:
    """Aligns lines i..j again between their neighbours, since they were placed where no one sings."""
    while i > 0 and aligned[i - 1]["text"] == aligned[i]["text"]:  # identical repeats get swapped: take them all
        i -= 1
    after = aligned[i - 1]["words"][-1]["end"] if i else 0.0
    before = aligned[j + 1]["words"][0]["start"] if j + 1 < len(aligned) else clip.frames * clip.frame
    texts = [aligned[k]["text"] for k in range(i, j + 1)]
    if before - after < MIN_WORD * len(" ".join(texts).split()):  # tangled neighbours: untangle sorts them later
        print(f"no room to re-align: {' / '.join(texts)}", file=sys.stderr)
        return
    regions = voiced_regions(clip.samples, SAMPLE_RATE, after, before)
    if len(regions) == len(texts):  # one stretch of voice per line: each line goes on its own
        for k, text, region in zip(range(i, j + 1), texts, regions, strict=True):
            aligned[k]["words"] = spread(text.split(), *region)
    else:
        words = clip.words_in(" ".join(texts), int(after / clip.frame), int(before / clip.frame), "edges")
        if words is None:
            print(f"no room to re-align: {' / '.join(texts)}", file=sys.stderr)
            return
        for k, text in zip(range(i, j + 1), texts, strict=True):
            n = len(text.split())
            aligned[k]["words"], words = words[:n], words[n:]
    print(f"re-aligned off the silence: {' / '.join(texts)}", file=sys.stderr)


def align(vocals_wav: str, lines: list[Line], language: str) -> list[dict]:
    """[{"text", "words": [{"text", "start", "end", "score"}]}] per line, in seconds of the clip."""
    clip = _load_clip(vocals_wav, language)
    aligned = _full_pass(clip, lines)
    if any(l["lrc_start"] is not None for l in lines):
        _realign_by_lrc(clip, aligned, lines)
    for i, j in silent_runs(aligned, clip.samples, SAMPLE_RATE):
        _realign_run(clip, aligned, i, j)
    trimmed = [{**a, "words": trim_to_voice(a["words"], clip.samples, SAMPLE_RATE)} for a in aligned]
    return untangle(hold_lone_words(join_unheard_letters(trimmed), clip.samples, SAMPLE_RATE))
