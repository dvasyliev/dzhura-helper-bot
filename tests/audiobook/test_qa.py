import base64

import numpy as np
import pytest

from dzhura_helper_bot.audiobook import qa
from dzhura_helper_bot.audiobook.tts import audio, tags

RATE = 24000
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
)  # 1x1 red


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


def test_a_tagged_mp3_with_a_cover_picture_is_checked_too():
    mp3 = audio.encode([tone(2), silence(4), tone(2)], RATE)
    tagged = tags.tag(mp3, title="T", track=1, album="A", artist=None, cover=PNG)
    [(start, length)] = qa.long_silences(tagged)
    assert start == pytest.approx(2, abs=0.3)
    assert length == pytest.approx(4, abs=0.5)


def test_unreadable_audio_has_no_silences():
    assert qa.long_silences(b"not an mp3") == []


LONG = "Це досить довге речення для перевірки звуку проти тексту."


def voiced(files: list[str] | None = None, lines: list[str] | None = None) -> qa.Voiced:
    lines = lines or ["Розділ", LONG, "Ні.", LONG + " Ще одне."]
    return qa.Voiced(2, "003", files or ["a.mp3"], lines, [0.0, 2.0, 9.0, 11.0], 20.0)


def test_words_are_lowercase_without_stress_marks_and_punctuation():
    assert qa.words("Ко\u0301ли ми, прийшли.") == ["коли", "ми", "прийшли"]
    assert qa.words("Don't stop, 2 times!") == ["don't", "stop", "2", "times"]


def test_agreement_is_one_for_the_same_words_and_low_for_other_sentences():
    assert qa.agreement("Коли ми прийшли.", "коли МИ прийшли") == 1.0
    assert qa.agreement("Коли ми прийшли додому.", "Зовсім інший текст тут") < qa.THRESHOLD


def test_sample_lines_skips_short_and_too_long_lines_and_is_deterministic():
    text = "\n".join(["Розділ", LONG, "Ні.", LONG, LONG])
    starts = [0.0, 2.0, 9.0, 11.0, 15.0]
    first = qa.sample_lines(text, starts, 60.0, 5, seed=1)
    assert [i for i, _, _ in first] == [1, 3]  # line 4 lasts 45 s
    assert first == qa.sample_lines(text, starts, 60.0, 5, seed=1)
    assert first[0] == (1, 2.0, 9.0)
    assert len(qa.sample_lines(text, starts, 60.0, 1, seed=1)) == 1


def test_check_finds_nothing_when_the_sound_matches():
    assert qa.check([voiced()], 5, "uk", lambda _p, start, _e, _l: LONG) == []


def test_check_reports_a_line_heard_as_something_else():
    [m] = qa.check([voiced()], 1, "uk", lambda *_: "Зовсім інший текст тут")
    assert m["chapter"] == 2
    assert m["line"] in (2, 4)
    assert m["expected"] == voiced().lines[m["line"] - 1]
    assert m["heard"] == "Зовсім інший текст тут"
    assert m["score"] < qa.THRESHOLD


def test_check_skips_a_chapter_of_two_files():
    heard: list[str] = []
    assert qa.check([voiced(["a.mp3", "b.mp3"])], 5, "uk", lambda *a: heard.append(a[0]) or "x") == []
    assert heard == []


def test_check_spreads_the_samples_over_the_chapters():
    asked: list[str] = []
    chapters = [voiced([f"{k}.mp3"]) for k in range(10)]
    qa.check(chapters, 3, "uk", lambda p, *_: asked.append(p) or LONG)
    assert asked == ["0.mp3", "3.mp3", "6.mp3"]
