"""Voiced sentences kept on disk, so a /regen or a retry voices only the sentences that changed.

A sentence is stored as 16-bit mono FLAC at <directory>/<hash[:2]>/<hash>.flac, the hash being sha256 of the
provider, the voice and the model's input. Each hit touches the file; `prune` removes files untouched for long."""

import hashlib
import os
import time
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
        except (sf.LibsndfileError, FileNotFoundError):
            return None
        path.touch()
        return audio

    def put(self, key: str, audio: np.ndarray, rate: int) -> np.ndarray:
        """Writes the sound and returns what `get` would give back, so a fresh and a cached sentence sound the same."""
        path = self.path(key)
        if path is None:
            return audio
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_name(f"{path.name}.part")
        sf.write(part, audio, rate, format="FLAC", subtype="PCM_16")
        os.replace(part, path)
        return sf.read(path, dtype="float32")[0]

    def prune(self, max_age_days: int = 7) -> int:
        """Removes the files not read or written for `max_age_days`; returns how many."""
        if self.directory is None:
            return 0
        limit = time.time() - max_age_days * 86400
        old = [f for f in self.directory.rglob("*.flac") if f.stat().st_mtime < limit]
        for file in old:
            file.unlink()
        return len(old)


def cached(
    cache: SentenceCache,
    provider: str,
    voice: str,
    text: str,
    rate: int,
    generate: Callable[[], np.ndarray],
) -> np.ndarray:
    """The sound of `text` (the model's input) from the cache, or `generate()` stored for next time."""
    key = hashlib.sha256("\0".join((provider, voice, text)).encode()).hexdigest()
    hit = cache.get(key)
    return hit if hit is not None else cache.put(key, generate(), rate)
