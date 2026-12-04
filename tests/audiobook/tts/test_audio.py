import numpy as np
import pytest

from dzhura_helper_bot.audiobook.tts import audio
from dzhura_helper_bot.audiobook.tts.kokoro import english_text

RATE = 100


def second() -> np.ndarray:
    return np.full(RATE, 0.05, dtype=np.float32)


def speak(line: str) -> list[tuple[str, np.ndarray]]:
    """One second of sound per sentence."""
    return [(sentence, second()) for sentence in line.split(". ") if sentence.strip()]


def durations(part: list[np.ndarray]) -> list[float]:
    return [len(a) / RATE for a in part]


def test_pause_follows_the_last_character() -> None:
    assert audio.pause_after("Так.") == audio.PAUSES["."]
    assert audio.pause_after("Справді?") == audio.PAUSES["?"]
    assert audio.pause_after("Ну…") == audio.PAUSES["…"]
    assert audio.pause_after("Він сказав: «Так.»") == audio.PAUSES["."], "closing quotes are skipped"
    assert audio.pause_after("Так, ось") == audio.PAUSE_SENTENCES, "no mark: the default"
    assert audio.PAUSES["…"] > audio.PAUSES["."]
    assert audio.pause_after("Справді?]") == audio.PAUSES["?"]
    assert audio.pause_after("Він: ‹Так.›’") == audio.PAUSES["."]
    assert audio.pause_after("Ну...") == audio.PAUSES["…"]


def test_pauses() -> None:
    parts, _ = audio.timeline("One. Two.\n\nChapter Two\nThree.", speak, RATE)
    assert [durations(p) for p in parts] == [
        [1, audio.PAUSE_SENTENCES, 1, audio.PAUSE_PARAGRAPH, 1, audio.PAUSE_HEADING, 1, audio.PAUSE_PARAGRAPH]
    ], "inside a line the sentence's own pause; a longer one after the line, the longest after a heading"


def test_pause_inside_a_line_follows_the_sentence_mark() -> None:
    def two(line: str) -> list[tuple[str, np.ndarray]]:
        return [("Що?", second()), ("Ні.", second())]

    parts, _ = audio.timeline("x.", two, RATE)
    assert durations(parts[0]) == [1, audio.PAUSES["?"], 1, audio.PAUSE_PARAGRAPH]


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
    p, h, s = audio.PAUSE_PARAGRAPH, audio.PAUSE_HEADING, audio.PAUSES["."]
    assert starts == pytest.approx([0, 2 + s + p, 2 + s + p, 3 + s + p + h]), (
        "one per line, empty ones too, across parts"
    )


def test_assemble_makes_lossless_wav_so_master_is_the_only_mp3_encode() -> None:
    parts, starts = audio.assemble("One. Two.", speak, 24000)
    assert len(parts) == 1
    assert starts == [0]
    assert parts[0][:4] == b"RIFF", "not mp3: the master pass does the one lossy encode"


def test_join_wav_makes_one_wav_of_all_parts() -> None:
    rate = 24000
    one = audio.to_wav([np.zeros(rate, dtype=np.float32)], rate)
    joined = audio.join_wav([one, one, one])
    assert joined[:4] == b"RIFF"
    assert mp3_seconds(joined) == pytest.approx(3 * mp3_seconds(one), abs=0.01)


def test_english_text() -> None:
    assert english_text("CHAPTER XII. The Yacht") == "CHAPTER 12. The Yacht"
    assert english_text("Part IV") == "Part 4"
    assert english_text("I said, Chapter I was fine. Louis XIV") == "I said, Chapter 1 was fine. Louis XIV"


def decode(data: bytes) -> np.ndarray:
    """Decoded to 8 kHz 16-bit mono."""
    import subprocess

    pcm = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", "8000", "pipe:1"],
        input=data,
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(pcm, dtype=np.int16)


def mp3_seconds(data: bytes) -> float:
    return len(decode(data)) / 8000


def mp3_rate(data: bytes) -> int:
    import re
    import subprocess

    info = subprocess.run(["ffmpeg", "-hide_banner", "-i", "pipe:0"], input=data, capture_output=True).stderr
    return int(re.search(rb"(\d+) Hz", info).group(1))  # type: ignore[union-attr]


def rms_db(data: bytes) -> float:
    samples = decode(data).astype(np.float64) / 32768
    return 20 * np.log10(np.sqrt(np.mean(samples**2)))


def test_master_levels_two_tracks_of_different_loudness() -> None:
    rate = 24000
    tone = np.sin(2 * np.pi * 220 * np.arange(3 * rate) / rate).astype(np.float32)
    quiet, loud = (audio.master(audio.to_wav([tone * amp], rate), 1.0) for amp in (0.01, 0.5))
    assert abs(rms_db(quiet) - rms_db(loud)) < 1.5
    assert mp3_rate(quiet) == rate, "the output keeps the input's sample rate"


def test_master_keeps_a_silent_track_and_still_speeds_it_up() -> None:
    rate = 24000
    silence = audio.to_wav([np.zeros(2 * rate, dtype=np.float32)], rate)
    assert mp3_seconds(audio.master(silence, 1.0)) == pytest.approx(mp3_seconds(silence), abs=0.15)
    assert mp3_seconds(audio.master(silence, 1.25)) == pytest.approx(mp3_seconds(silence) / 1.25, abs=0.15)


def test_master_speeds_up() -> None:
    rate = 24000
    two_seconds = audio.to_wav([np.sin(np.linspace(0, 2000, 2 * rate)).astype(np.float32) * 0.3], rate)
    # An mp3 encoder adds a few dozen ms of padding each time.
    assert mp3_seconds(audio.master(two_seconds, 1.25)) == pytest.approx(mp3_seconds(two_seconds) / 1.25, abs=0.15)
