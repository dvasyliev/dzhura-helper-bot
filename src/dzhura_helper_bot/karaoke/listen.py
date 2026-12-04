"""Listens to the vocal stem with Whisper: the song's language and what is sung."""

import json
import os
from pathlib import Path
from typing import cast

import numpy as np
from pydantic import BaseModel

from dzhura_helper_bot.karaoke.lyrics import text_language

WHISPER_MODEL = "mlx-community/whisper-large-v3-turbo"
LANGUAGES = ("uk", "ru", "en")  # the ones the word aligner knows
CYRILLIC = ("uk", "ru")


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


def loudest_window(samples: np.ndarray, sr: int, length: int) -> int:
    """Start (in samples, on a whole second) of the loudest `length` of the clip; 0 when the clip is shorter."""
    seconds = len(samples) // sr
    window = length // sr
    if seconds <= window:
        return 0
    energy = np.square(samples[: seconds * sr].astype(np.float64)).reshape(seconds, sr).sum(axis=1)
    sums = np.convolve(energy, np.ones(window), mode="valid")
    return int(np.argmax(sums)) * sr


def choose_language(probs: dict[str, float], title: str) -> str:
    """The language Whisper finds likeliest among the aligner's; a Cyrillic title narrows it to uk or ru, a title with
    letters of one of them decides it."""
    known = text_language(title)
    if known in CYRILLIC:
        return known
    candidates = CYRILLIC if any("а" <= c <= "я" for c in title.lower()) else LANGUAGES
    return max(candidates, key=lambda c: probs.get(c, 0.0))


def _detect_language(audio: np.ndarray, title: str) -> str:
    """Whisper detects the language on the first 30 s, often a silent intro: here, on the loudest 30 s of the voice."""
    import mlx.core as mx
    from mlx_whisper.audio import N_FRAMES, N_SAMPLES, SAMPLE_RATE, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.transcribe import ModelHolder

    model = ModelHolder.get_model(WHISPER_MODEL, mx.float16)
    start = loudest_window(audio, SAMPLE_RATE, N_SAMPLES)
    mel = log_mel_spectrogram(audio[start : start + N_SAMPLES], n_mels=model.dims.n_mels)
    _, probs = model.detect_language(pad_or_trim(mel, N_FRAMES, axis=-2).astype(mx.float16))
    return choose_language(cast(dict[str, float], probs), title)


def words_of(result: dict) -> list[dict]:
    """Whisper's words, with start and end, from a mlx-whisper result made with word timestamps."""
    return [
        {
            "text": w["word"].strip(),
            "start": round(w["start"], 2),
            "end": round(w["end"], 2),
            "probability": round(w.get("probability", 1.0), 2),
        }
        for s in cast(list[dict], result["segments"])
        for w in s.get("words", [])
    ]


def cached(work_dir: str) -> dict | None:
    """The listen.json content; None when it is missing or has no words (an older file, listened again)."""
    cache = Path(work_dir, "listen.json")
    if not cache.exists():
        return None
    data = json.loads(cache.read_text(encoding="utf-8"))
    return Heard.model_validate(data).model_dump() if "words" in data else None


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
    lines = [s["text"].strip() for s in segments if s["text"].strip()]
    heard = {"language": result["language"], "text": " ".join(lines), "lines": lines, "words": words_of(result)}
    with open(os.path.join(work_dir, "listen.json"), "w", encoding="utf-8") as f:
        json.dump(heard, f, ensure_ascii=False, indent=1)
    return heard
