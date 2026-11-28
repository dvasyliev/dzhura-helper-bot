import numpy as np
import pytest

from dzhura_helper_bot.audiobook.tts import audio
from dzhura_helper_bot.audiobook.tts.kokoro import english_text

RATE = 100


def second() -> np.ndarray:
    return np.full(RATE, 0.05, dtype=np.float32)


def speak(line: str) -> list[np.ndarray]:
    """One second of sound per sentence."""
    return [second() for sentence in line.split(". ") if sentence.strip()]


def durations(part: list[np.ndarray]) -> list[float]:
    return [len(a) / RATE for a in part]


def test_pauses() -> None:
    parts, _ = audio.timeline("One. Two.\n\nChapter Two\nThree.", speak, RATE)
    assert [durations(p) for p in parts] == [
        [1, audio.PAUSE_SENTENCES, 1, audio.PAUSE_PARAGRAPH, 1, audio.PAUSE_HEADING, 1, audio.PAUSE_PARAGRAPH]
    ], "a sentence pause inside a line, a longer one after it, the longest after a heading; empty lines add nothing"


def test_new_part_after_max_seconds(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(audio, "MAX_PART_SECONDS", 3)
    parts, _ = audio.timeline("One.\nTwo.\nThree.", speak, RATE)
    assert [durations(p) for p in parts] == [
        [1, audio.PAUSE_PARAGRAPH, 1, audio.PAUSE_PARAGRAPH],
        [1, audio.PAUSE_PARAGRAPH],
    ]


def test_line_starts_count_from_the_chapter_start(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(audio, "MAX_PART_SECONDS", 3)
    _, starts = audio.timeline("One. Two.\n\nChapter Two\nThree.", speak, RATE)
    p, h, s = audio.PAUSE_PARAGRAPH, audio.PAUSE_HEADING, audio.PAUSE_SENTENCES
    assert starts == pytest.approx([0, 2 + s + p, 2 + s + p, 3 + s + p + h]), (
        "one per line, empty ones too, across parts"
    )


def test_loudness_evened_out() -> None:
    quiet = audio.even_out(np.full(RATE, 0.01, dtype=np.float32))
    loud = audio.even_out(np.full(RATE, 0.9, dtype=np.float32))
    assert quiet.max() == pytest.approx(0.02), "at most twice louder"
    assert loud.max() == pytest.approx(0.45), "at most twice quieter"


def test_assemble_makes_mp3() -> None:
    parts, starts = audio.assemble("One. Two.", speak, 24000)
    assert len(parts) == 1
    assert starts == [0]
    assert parts[0][:3] == b"ID3" or parts[0][0] == 0xFF, "mp3 frame or tag"


def test_english_text() -> None:
    assert english_text("CHAPTER XII. The Yacht") == "CHAPTER 12. The Yacht"
    assert english_text("Part IV") == "Part 4"
    assert english_text("I said, Chapter I was fine. Louis XIV") == "I said, Chapter 1 was fine. Louis XIV"


def mp3_seconds(data: bytes) -> float:
    """Decoded to 8 kHz 16-bit mono: two bytes per sample."""
    import subprocess

    pcm = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", "8000", "pipe:1"],
        input=data,
        capture_output=True,
        check=True,
    ).stdout
    return len(pcm) / 2 / 8000


def test_change_tempo_speeds_up_and_keeps_tempo_one_as_is() -> None:
    rate = 24000
    two_seconds = audio.encode([np.sin(np.linspace(0, 2000, 2 * rate)).astype(np.float32) * 0.3], rate)
    assert audio.change_tempo(two_seconds, 1.0) is two_seconds
    # An mp3 encoder adds a few dozen ms of padding each time.
    assert mp3_seconds(audio.change_tempo(two_seconds, 1.25)) == pytest.approx(
        mp3_seconds(two_seconds) / 1.25, abs=0.15
    )
