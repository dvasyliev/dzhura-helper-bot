"""Voiced sentences kept on disk, so a /regen or a retry voices only the sentences that changed.

A sentence is stored as 16-bit mono FLAC at <directory>/<hash[:2]>/<hash>.flac, the hash being sha256 of the
model, the voice and the model's input. Each hit touches the file; `prune` removes files untouched for long."""

import hashlib
import os
import time
from importlib.metadata import PackageNotFoundError, version
from collections.abc import Callable
from pathlib import Path

import numpy as np
import soundfile as sf


class SentenceCache:
    def __init__(self, directory: str | None) -> None:
        self.directory = Path(directory) if directory else None

    def path(self, key: str) -> Path | None:
        return self.directory / key[:2] / f"{key}.flac" if self.directory else None

    def get(self, key: str) -> np.ndarray | None:
        path = self.path(key)
        if path is None:
            return None
        try:
            audio, _ = sf.read(path, dtype="float32")
            if len(audio) != sf.info(path).frames:  # a cut-off file may decode to fewer frames without an error
                return None
            path.touch()
        except (sf.LibsndfileError, OSError):
            return None
        return audio

    def put(self, key: str, audio: np.ndarray, rate: int) -> np.ndarray:
        """Writes the sound and returns what `get` would give back, so a fresh and a cached sentence sound the same.
        Best effort: when the file cannot be written, the sound is returned as it is."""
        path = self.path(key)
        if path is None:
            return audio
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            part = path.with_name(f"{path.name}.part")
            sf.write(part, audio, rate, format="FLAC", subtype="PCM_16")
            os.replace(part, path)
            return sf.read(path, dtype="float32")[0]
        except (sf.LibsndfileError, OSError):
            return audio

    def prune(self, max_age_days: int = 7) -> int:
        """Removes the files (and unfinished `.part` ones) not read or written for `max_age_days`; returns how many.
        Never raises: a file that cannot be checked or removed is left."""
        if self.directory is None:
            return 0
        limit = time.time() - max_age_days * 86400
        removed = 0
        for file in [*self.directory.rglob("*.flac"), *self.directory.rglob("*.flac.part")]:
            try:
                if file.stat().st_mtime < limit:
                    file.unlink()
                    removed += 1
            except OSError:
                continue
        return removed


def model_id(package: str) -> str:
    """«holos-tts-mlx 0.1.2»: part of the cache key, so a model upgrade does not reuse the old sound."""
    try:
        return f"{package} {version(package)}"
    except PackageNotFoundError:
        return package


def cached(
    cache: SentenceCache,
    model: str,
    voice: str,
    text: str,
    rate: int,
    generate: Callable[[], np.ndarray],
) -> np.ndarray:
    """The sound of `text` (the model's input) from the cache, or `generate()` stored for next time."""
    key = hashlib.sha256("\0".join((model, voice, text)).encode()).hexdigest()
    hit = cache.get(key)
    return hit if hit is not None else cache.put(key, generate(), rate)
