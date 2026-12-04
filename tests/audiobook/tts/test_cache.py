import os
import time
from pathlib import Path

import numpy as np
import pytest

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


def key_path(cache: SentenceCache, tmp_path: Path) -> tuple[str, Path]:
    cached(cache, "holos", "v", "abc", RATE, Counter())
    (flac,) = tmp_path.rglob("*.flac")
    return flac.stem, flac


def test_unfinished_file_is_ignored(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    key, flac = key_path(cache, tmp_path)
    flac.rename(flac.with_name(f"{flac.name}.part"))
    assert cache.get(key) is None


def test_garbage_file_is_replaced(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    key, flac = key_path(cache, tmp_path)
    flac.write_bytes(os.urandom(10))
    assert cache.get(key) is None
    cached(cache, "holos", "v", "abc", RATE, generate)
    assert generate.calls == 1
    assert cache.get(key) is not None


def test_cut_off_file_is_ignored_and_replaced(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    key, flac = key_path(cache, tmp_path)
    data = flac.read_bytes()
    flac.write_bytes(data[: len(data) // 2])
    assert cache.get(key) is None
    cached(cache, "holos", "v", "abc", RATE, generate)
    assert generate.calls == 1
    assert cache.get(key) is not None


def test_model_change_misses_the_cache(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    generate = Counter()
    cached(cache, "holos 1", "v", "abc", RATE, generate)
    cached(cache, "holos 2", "v", "abc", RATE, generate)
    assert generate.calls == 2


def test_unwritable_directory_still_returns_the_sound(tmp_path: Path) -> None:
    blocked = tmp_path / "file"
    blocked.write_text("not a directory")
    cache = SentenceCache(str(blocked / "cache"))
    audio = cached(cache, "holos", "v", "abc", RATE, Counter())
    assert np.array_equal(audio, sine())


def test_prune_removes_old_unfinished_files(tmp_path: Path) -> None:
    cache = SentenceCache(str(tmp_path))
    _, flac = key_path(cache, tmp_path)
    part = flac.with_name(f"{flac.name}.part")
    part.write_bytes(b"half")
    ten_days_ago = time.time() - 10 * 86400
    os.utime(part, (ten_days_ago, ten_days_ago))
    assert cache.prune(7) == 1
    assert not part.exists() and flac.exists()


def test_prune_survives_a_file_vanishing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    cache = SentenceCache(str(tmp_path))
    _, flac = key_path(cache, tmp_path)
    ten_days_ago = time.time() - 10 * 86400
    os.utime(flac, (ten_days_ago, ten_days_ago))

    def gone(self: Path, *args: object, **kwargs: object) -> None:
        raise FileNotFoundError

    monkeypatch.setattr(Path, "unlink", gone)
    assert cache.prune(7) == 0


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
