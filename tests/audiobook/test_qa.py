import numpy as np
import pytest

from dzhura_helper_bot.audiobook import qa
from dzhura_helper_bot.audiobook.tts import audio

RATE = 24000


def tone(seconds: float) -> np.ndarray:
    return (0.5 * np.sin(2 * np.pi * 220 * np.arange(int(seconds * RATE)) / RATE)).astype(np.float32)


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(seconds * RATE), dtype=np.float32)


def test_a_long_gap_is_found_with_its_start_and_length():
    mp3 = audio.encode([tone(2), silence(4), tone(2)], RATE)
    [(start, length)] = qa.long_silences(mp3)
    assert start == pytest.approx(2, abs=0.3)
    assert length == pytest.approx(4, abs=0.5)


def test_heading_pauses_are_not_long_silences():
    assert qa.long_silences(audio.encode([tone(2), silence(1.2), tone(2)], RATE)) == []


def test_a_silence_open_at_the_end_counts_to_the_end():
    [(start, length)] = qa.long_silences(audio.encode([tone(2), silence(4)], RATE))
    assert start == pytest.approx(2, abs=0.3)
    assert length == pytest.approx(4, abs=0.5)


def test_unreadable_audio_has_no_silences():
    assert qa.long_silences(b"not an mp3") == []
