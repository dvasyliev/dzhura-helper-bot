import numpy as np
import pytest

from dzhura_helper_bot.karaoke.sounding import FRAME, Voice, flashes, late_starts, unlit, vowels


def voice(spans: list[tuple[float, float]], onsets: list[float], length: float = 10.0) -> Voice:
    """A voice sounding over `spans` (seconds), a sung sound beginning at each of `onsets`."""
    voiced = np.zeros(round(length / FRAME), dtype=bool)
    for start, end in spans:
        voiced[round(start / FRAME) : round(end / FRAME)] = True
    return Voice(voiced, np.array(onsets))


def line(*words: tuple[str, float, float]) -> dict:
    return {"text": " ".join(w[0] for w in words), "words": [{"text": t, "start": s, "end": e} for t, s, e in words]}


def test_vowels_counts_ukrainian_and_english_syllables() -> None:
    assert [vowels(w) for w in ["з", "А", "хлопцями", "змішав", "їй", "techno"]] == [0, 1, 3, 2, 1, 2]


def test_flashes_finds_a_word_lit_shorter_than_its_sound() -> None:
    # «А» lit 0.1 s, its sound runs 0.35 s until «ми» begins
    lines = [line(("А", 1.0, 1.1), ("ми", 1.35, 1.6))]

    found = flashes(lines, voice([(1.0, 1.6)], [1.0, 1.35]))

    assert [(at, text) for at, text in found] == [(1.0, "«А» lit 0.10 s, its sound lasts 0.35 s")]


def test_flashes_leaves_a_short_word_sung_short() -> None:
    # fast rap: «і» is sung 0.1 s, the next syllable begins right after it
    lines = [line(("і", 1.0, 1.1), ("ми", 1.1, 1.4))]

    assert flashes(lines, voice([(1.0, 1.4)], [1.0, 1.1])) == []


def test_flashes_counts_a_word_with_no_vowel_after_it_as_its_tail() -> None:
    # ТЕХНО 0:04: «ми з» is sung as one syllable, «ми» lit 0.13 s and «з» 0.1 s on the vowel of «ми» held 0.23 s
    lines = [line(("ми", 4.54, 4.67), ("з", 4.67, 4.77), ("хлопцями", 4.77, 5.29))]

    assert flashes(lines, voice([(4.54, 5.29)], [4.54, 4.77])) == []


def test_unlit_finds_voice_inside_a_line_with_no_word_lit() -> None:
    # «змішав» held 28.78-30.69 with nothing lit, the word itself lit late at 30.70
    lines = [line(("сльозами", 28.0, 28.78), ("змішав", 30.7, 30.85))]

    found = unlit(lines, voice([(28.0, 30.9)], [28.0, 28.4], length=32.0))

    assert len(found) == 1
    assert found[0][0] == pytest.approx(28.78, abs=0.02)
    assert "1.9 s" in found[0][1]


def test_unlit_leaves_voice_between_lines() -> None:
    # an ad-lib between two lines the lyrics lack stays unlit
    lines = [line(("Вона", 1.0, 1.5)), line(("любила", 3.0, 3.5))]

    assert unlit(lines, voice([(1.0, 3.5)], [1.0, 2.0, 3.0])) == []


def test_late_starts_finds_a_word_begun_after_its_voice() -> None:
    # ТЕХНО 0:04: the voice of «А» begins at 3.85 (a short breath at 4.15), it is lit at 4.34
    lines = [line(("Вона", 0.7, 1.0)), line(("А", 4.34, 4.44), ("ми", 4.44, 4.7))]

    found = late_starts(lines, voice([(0.7, 1.0), (3.85, 4.15), (4.25, 4.7)], [0.7, 3.85, 4.44]))

    assert [(at, text) for at, text in found] == [(4.34, "«А» starts 0.49 s after its voice begins")]


def test_late_starts_leaves_an_onset_with_no_voice_after_it() -> None:
    # a click at 3.6 before the line, the voice begins with the word
    lines = [line(("А", 3.87, 4.0))]

    assert late_starts(lines, voice([(3.87, 4.3)], [3.6, 3.87])) == []


def test_late_starts_leaves_a_word_on_its_onset() -> None:
    lines = [line(("А", 3.87, 4.0), ("ми", 4.0, 4.3))]

    assert late_starts(lines, voice([(3.85, 4.3)], [3.85, 4.0])) == []
