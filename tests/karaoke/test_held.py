import numpy as np
import pytest
from swift_f0 import FRAME_PERIOD

from dzhura_helper_bot.karaoke.align import SAMPLE_RATE
from dzhura_helper_bot.karaoke.held import fit_held_hums, held_hums, held_notes, pitch, sung_on


def line(*words: tuple[str, float, float]) -> dict:
    return {"text": " ".join(w[0] for w in words), "words": [{"text": t, "start": a, "end": b} for t, a, b in words]}


def frames(*notes: tuple[float, float]) -> np.ndarray:
    """Pitch per frame: each (seconds, MIDI note), NaN for a note of 0."""
    return np.concatenate([np.full(round(s / FRAME_PERIOD), np.nan if n == 0 else n) for s, n in notes])


def test_pitch_finds_a_sung_tone() -> None:
    t = np.arange(SAMPLE_RATE) / SAMPLE_RATE
    voice = sum(0.3 / k * np.sin(2 * np.pi * 261.63 * k * t) for k in range(1, 8))  # C4 with its overtones
    midi = pitch(np.asarray(voice, dtype=np.float32))

    assert np.nanmedian(midi) == pytest.approx(60, abs=0.3)


def test_held_notes_are_the_long_steady_ones() -> None:
    midi = frames((0.5, 0), (1.6, 60), (0.2, 62), (0.1, 0), (0.6, 55), (1.2, 55.3))

    assert held_notes(midi, offset=10.0) == [
        (pytest.approx(10.5, abs=0.02), pytest.approx(12.1, abs=0.02)),
        (pytest.approx(12.4, abs=0.02), pytest.approx(14.2, abs=0.02)),
    ]


def test_a_sung_sound_line_ends_its_first_word_where_its_held_note_ends() -> None:
    lines = [line(("Ой,", 5.45, 6.25), ("йо-йо-йой", 6.25, 8.64))]

    fitted = fit_held_hums(lines, [(5.65, 7.57)])

    assert [(w["start"], w["end"]) for w in fitted[0]["words"]] == [(5.45, 7.57), (7.57, 8.64)]


def test_a_first_word_begun_inside_its_note_starts_with_it_after_the_line_before() -> None:
    lines = [line(("Рана", 30.0, 37.9)), line(("Ой,", 38.74, 39.32), ("йо-йо-йой", 39.32, 41.06))]

    fitted = fit_held_hums(lines, [(37.8, 40.03)])

    assert fitted[1]["words"][0]["start"] == 37.9


def test_lines_on_their_note_word_lines_and_notes_with_no_room_left_stay() -> None:
    on_note = line(("Ой,", 0.22, 2.17), ("йо-йо-йой", 2.2, 3.47))
    words = line(("Ой,", 11.0, 11.2), ("що", 11.2, 11.4), ("коїться", 11.4, 13.0))
    whole = line(("Ой,", 20.0, 20.5), ("йо-йо-йой", 20.5, 21.0))
    lines = [on_note, words, whole]

    assert held_hums(lines, [(0.3, 2.13), (11.0, 12.9), (20.0, 20.9)]) == {}
    assert fit_held_hums(lines, [(0.3, 2.13)]) is lines


def test_a_note_held_under_the_line_before_is_not_the_next_lines_note() -> None:
    lines = [
        line(("Марія", 156.0, 159.17)),
        line(("У-у-у,", 159.2, 159.6), ("у-у-у-у-у,", 159.6, 160.3), ("у-у-у,", 160.3, 161.0)),
    ]

    assert sung_on(lines, [(158.30, 159.36)]) == {}
    assert fit_held_hums(lines, [(158.30, 159.36)]) is lines
