"""Listens to the vocal stem with Whisper: the song's language and what is sung."""

import json
import os
import re
from itertools import groupby
from pathlib import Path
from typing import cast

import numpy as np
from pydantic import BaseModel

from dzhura_helper_bot.karaoke.lyrics import text_language

WHISPER_MODEL = "mlx-community/whisper-large-v3-turbo"
LANGUAGES = ("uk", "ru", "en")  # the ones the word aligner knows
CYRILLIC = ("uk", "ru")
# What Whisper writes over music or wordless singing: the endings of the videos it learnt from. Found in 20 of the
# songs' transcripts; one became an ad-lib line in Teresa & Maria.
MADE_UP = ("дякую за перегляд", "субтитры сделал dimatorzok", "субтитры создавал dimatorzok", "продолжение следует")
_MADE_UP = re.compile("|".join(rf"{re.escape(p)}[.!]*" for p in MADE_UP), re.I)
MAX_RUN = 5  # measured: a real chorus ends a transcript with the same line 4 times; a loop runs to hundreds
JOIN_GAP = 0.05  # seconds; a part starting with «-» this close to the word before is the rest of it («Грі» «-о,»)


class Word(BaseModel):
    """A word Whisper heard, in song time."""

    text: str
    start: float
    end: float
    probability: float = 1.0  # how sure Whisper was; a listen.json from before has none


class Heard(BaseModel):
    """What listen.json holds."""

    language: str
    text: str
    lines: list[str]
    words: list[Word] = []


VOICED = 0.25  # a window with less than this share of the loudest one's energy is an intro, an outro or a pause


def voiced_windows(samples: np.ndarray, sr: int, length: int) -> list[int]:
    """Starts (in samples) of the clip's back-to-back `length` windows that hold singing; [0] for a shorter clip."""
    window = length // sr
    count = len(samples) // sr // window
    if count == 0:
        return [0]
    energy = np.square(samples[: count * length].astype(np.float64)).reshape(count, length).sum(axis=1)
    return [i * length for i in range(count) if energy[i] >= VOICED * energy.max()]


def summed(probs: list[dict[str, float]]) -> dict[str, float]:
    """Each language's probabilities added up over the windows."""
    total: dict[str, float] = {}
    for p in probs:
        for language, value in p.items():
            total[language] = total.get(language, 0.0) + value
    return total


def choose_language(probs: dict[str, float], title: str) -> str:
    """The language Whisper finds likeliest among the aligner's; a Cyrillic title narrows it to uk or ru, a title with
    letters of one of them decides it."""
    known = text_language(title)
    if known in CYRILLIC:
        return known
    candidates = CYRILLIC if any("а" <= c <= "я" for c in title.lower()) else LANGUAGES
    return max(candidates, key=lambda c: probs.get(c, 0.0))


def _detect_language(audio: np.ndarray, title: str) -> str:
    """Whisper detects the language on the first 30 s, often a silent intro: here, on every sung 30 s, added up, so
    a loud chorus in another language (Teresa & Maria's English one) does not outvote the verses."""
    import mlx.core as mx
    from mlx_whisper.audio import N_FRAMES, N_SAMPLES, SAMPLE_RATE, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.transcribe import ModelHolder

    model = ModelHolder.get_model(WHISPER_MODEL, mx.float16)
    probs = []
    for start in voiced_windows(audio, SAMPLE_RATE, N_SAMPLES):
        mel = log_mel_spectrogram(audio[start : start + N_SAMPLES], n_mels=model.dims.n_mels)
        _, p = model.detect_language(pad_or_trim(mel, N_FRAMES, axis=-2).astype(mx.float16))
        probs.append(cast(dict[str, float], p))
    return choose_language(summed(probs), title)


def _plain(text: str) -> str:
    return re.sub(r"[^\w]", "", text.lower())


def tidy_words(words: list[dict]) -> list[dict]:
    """Whisper's words without its made-up phrases, a word it split at a hyphen («Грі», «-о,») joined again, with the
    parts' mean probability."""
    plain = [_plain(w["text"]) for w in words]
    phrases = [p.split() for p in MADE_UP]
    out: list[dict] = []
    parts: list[float] = []
    i = 0
    while i < len(words):
        if made_up := next((p for p in phrases if plain[i : i + len(p)] == p), None):
            i += len(made_up)
            continue
        w = words[i]
        if out and parts and w["text"].startswith("-") and w["start"] - out[-1]["end"] <= JOIN_GAP:
            parts.append(w.get("probability", 1.0))
            out[-1] = {**out[-1], "text": out[-1]["text"] + w["text"], "end": w["end"]}
            out[-1]["probability"] = round(sum(parts) / len(parts), 2)
        else:
            parts = [w.get("probability", 1.0)]
            out.append(dict(w))
        i += 1
    return out


def tidy_lines(lines: list[str]) -> list[str]:
    """The transcript's lines without Whisper's made-up phrases; a line left with no word is dropped. A line repeated
    in a row over MAX_RUN times is a Whisper loop (273 in a row once), kept once."""
    cleaned = [_MADE_UP.sub("", line).strip() for line in lines]
    kept = [line for line in cleaned if any(c.isalpha() for c in line)]
    out: list[str] = []
    for _, group in groupby(kept, key=_plain):
        run = list(group)
        out += run[:1] if len(run) > MAX_RUN else run
    return out


def words_of(result: dict) -> list[dict]:
    """Whisper's words, with start and end, from a mlx-whisper result made with word timestamps."""
    return tidy_words(
        [
            {
                "text": w["word"].strip(),
                "start": round(w["start"], 2),
                "end": round(w["end"], 2),
                "probability": round(w.get("probability", 1.0), 2),
            }
            for s in cast(list[dict], result["segments"])
            for w in s.get("words", [])
        ]
    )


def cached(work_dir: str) -> dict | None:
    """The listen.json content; None when it is missing or has no words (an older file, listened again)."""
    cache = Path(work_dir, "listen.json")
    if not cache.exists():
        return None
    data = json.loads(cache.read_text(encoding="utf-8"))
    if "words" not in data:
        return None
    heard = Heard.model_validate(data).model_dump()  # made before the tidying: tidied on reading
    lines = tidy_lines(heard["lines"])
    return {**heard, "text": " ".join(lines), "lines": lines, "words": tidy_words(heard["words"])}


def listen(vocals_wav: str, work_dir: str, title: str = "") -> dict:
    """{"language": "uk", "text": "...", "lines": [...], "words": [...]}, cached in <work_dir>/listen.json."""
    known = cached(work_dir)
    if known is not None:
        return known
    import mlx_whisper
    from mlx_whisper.audio import load_audio

    audio = np.array(load_audio(vocals_wav))
    # Not conditioning on earlier text keeps Whisper from looping a line through instrumental parts.
    result = mlx_whisper.transcribe(
        audio,
        path_or_hf_repo=WHISPER_MODEL,
        word_timestamps=True,
        condition_on_previous_text=False,
        verbose=None,
        language=_detect_language(audio, title),
    )
    segments = cast(list[dict], result["segments"])
    lines = tidy_lines([s["text"].strip() for s in segments])
    heard = {"language": result["language"], "text": " ".join(lines), "lines": lines, "words": words_of(result)}
    with open(os.path.join(work_dir, "listen.json"), "w", encoding="utf-8") as f:
        json.dump(heard, f, ensure_ascii=False, indent=1)
    return heard
