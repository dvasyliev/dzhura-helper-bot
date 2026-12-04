import os
import time
from pathlib import Path

import numpy as np

from dzhura_helper_bot.audiobook.tts.cache import SentenceCache, cached

RATE = 24000


def sine() -> np.ndarray:
    return (0.3 * np.sin(np.linspace(0, 200, RATE))).astype(np.float32)


class Counter:
    def __init__(self) -> None:
        self.calls = 0

    def __call__(self) -> np.ndarray:
        self.calls += 1
        return sine()


def test_miss_then_hit_returns_the_same_sound(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    first = cached(cache, "holos", "Speaker_0", "abc", RATE, generate)
    second = cached(cache, "holos", "Speaker_0", "abc", RATE, generate)
    assert generate.calls == 1
    assert np.array_equal(first, second)
    assert first.dtype == np.float32


def test_key_depends_on_voice_and_provider(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    cached(cache, "holos", "Speaker_0", "abc", RATE, generate)
    cached(cache, "holos", "Speaker_1", "abc", RATE, generate)
    cached(cache, "kokoro", "Speaker_0", "abc", RATE, generate)
    assert generate.calls == 3


def test_unfinished_file_is_ignored(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    cached(cache, "holos", "v", "abc", RATE, generate)
    (flac,) = tmp_path.rglob("*.flac")
    flac.write_bytes(os.urandom(10))
    (tmp_path / "x.flac.part").write_bytes(b"half")
    assert cache.get(flac.stem) is None
    cached(cache, "holos", "v", "abc", RATE, generate)
    assert generate.calls == 2
    assert cache.get(flac.stem) is not None


def test_prune_removes_only_old_files(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    cached(cache, "holos", "v", "old", RATE, generate)
    cached(cache, "holos", "v", "new", RATE, generate)
    old = next(tmp_path.rglob("*.flac"))
    ten_days_ago = time.time() - 10 * 86400
    os.utime(old, (ten_days_ago, ten_days_ago))
    assert cache.prune(7) == 1
    assert len(list(tmp_path.rglob("*.flac"))) == 1


def test_hit_refreshes_the_file_age(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    cached(cache, "holos", "v", "abc", RATE, generate)
    (flac,) = tmp_path.rglob("*.flac")
    ten_days_ago = time.time() - 10 * 86400
    os.utime(flac, (ten_days_ago, ten_days_ago))
    cached(cache, "holos", "v", "abc", RATE, generate)
    assert cache.prune(7) == 0


def test_no_directory_means_no_cache() -> None:
    cache = SentenceCache(None)
    generate = Counter()
    cached(cache, "holos", "v", "abc", RATE, generate)
    cached(cache, "holos", "v", "abc", RATE, generate)
    assert generate.calls == 2
    assert cache.prune() == 0


def test_chapter_revoiced_after_one_edit_voices_one_sentence(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()

    def voice(sentences: list[str]) -> None:
        for s in sentences:
            cached(cache, "holos", "v", s, RATE, generate)

    voice(["Один.", "Два.", "Три."])
    assert generate.calls == 3
    voice(["Один.", "Два!", "Три."])
    assert generate.calls == 4
