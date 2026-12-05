import numpy as np
import pytest
from swift_f0 import FRAME_PERIOD

from dzhura_helper_bot.karaoke.sounding import FRAME, Voice
from dzhura_helper_bot.karaoke.syllables import fit_line, notes, vote_priors
from dzhura_helper_bot.karaoke.word_syllables import pieces


def w(text: str, start: float, end: float) -> dict:
    return {"text": text, "start": start, "end": end}


@pytest.mark.parametrize(
    ("word", "parts"),
    [
        ("змішав", ["змі", "шав"]),
        ("хлопцями", ["хлоп", "ця", "ми"]),
        ("нюанс", ["ню", "анс"]),
        ("сім'я", ["сі", "м'я"]),
        ("мальва", ["маль", "ва"]),
        ("Техно,", ["Тех", "но,"]),
        ("techno", ["tech", "no"]),
        ("з", ["з"]),
        ("А", ["А"]),
    ],
)
def test_pieces_cut_a_word_before_the_consonant_of_each_next_vowel(word: str, parts: list[str]) -> None:
    assert pieces(word) == parts


def voice(spans: list[tuple[float, float]], onsets: list[float], length: float = 4.0) -> Voice:
    voiced = np.zeros(round(length / FRAME), dtype=bool)
    for start, end in spans:
        voiced[round(start / FRAME) : round(end / FRAME)] = True
    return Voice(voiced, np.array(onsets))


def midi(levels: list[tuple[float, float, float]], length: float = 4.0) -> np.ndarray:
    """A pitch track: each (start, end, MIDI note), NaN elsewhere."""
    out = np.full(round(length / FRAME_PERIOD), np.nan)
    for start, end, note in levels:
        out[round(start / FRAME_PERIOD) : round(end / FRAME_PERIOD)] = note
    return out


def test_notes_cut_the_voice_at_onsets_and_pitch_jumps() -> None:
    found = notes(voice([(1.0, 2.0)], [1.0, 1.4]), midi([(1.0, 1.7, 60.0), (1.7, 2.0, 64.0)]))

    assert found == [
        pytest.approx((1.0, 1.4)),
        pytest.approx((1.4, 1.7), abs=0.02),
        pytest.approx((1.7, 2.0), abs=0.02),
    ]


def test_notes_join_a_piece_too_short_to_be_a_note() -> None:
    found = notes(voice([(1.0, 2.0)], [1.0, 1.4, 1.97]), midi([]))

    assert found == [pytest.approx((1.0, 1.4)), pytest.approx((1.4, 2.0))]


def test_fit_line_starts_each_syllable_on_its_note() -> None:
    (word,) = fit_line([w("хлопцями", 1.0, 1.9)], [(1.0, 1.9)], [(1.0, 1.2), (1.2, 1.5), (1.5, 2.0)], 0.5, 2.5) or []

    assert (word["start"], word["end"], word["syllables"]) == (1.0, 2.0, [1.0, 1.2, 1.5])


def test_fit_line_holds_a_syllable_over_the_notes_after_it() -> None:
    # ТЕХНО 0:04: «А» is sung from 3.86, a breath, then held on until 4.7
    (word,) = fit_line([w("А", 4.34, 4.44)], [(3.9, 4.4)], [(3.86, 4.15), (4.25, 4.7)], 3.3, 5.0) or []

    assert (word["start"], word["end"]) == (3.86, 4.7)
    assert "syllables" not in word


def test_fit_line_keeps_the_voted_time_of_syllables_sharing_one_note() -> None:
    # Онліфанс 1:01: fast rap, «є нюанс» is one note with no onset inside
    found = fit_line(
        [w("є", 61.0, 61.2), w("нюанс", 61.3, 61.9)], [(61.0, 61.2), (61.3, 61.9)], [(60.98, 62.38)], 60.5, 63.0
    )

    assert [(x["start"], x["end"], x.get("syllables")) for x in found or []] == [
        (60.98, 61.3, None),
        (61.3, 62.38, [61.3, 61.6]),
    ]


def test_fit_line_gives_nothing_without_a_note_in_reach() -> None:
    assert fit_line([w("А", 4.34, 4.44)], [(4.34, 4.44)], [(10.0, 11.0)], 3.7, 5.4) is None


def test_vote_priors_trust_a_vote_of_three_marks_and_not_of_two() -> None:
    # Teresa & Maria 0:34: Whisper missed «У-у-у-у-у», and the CTC mark and an onset alone pulled it 0.35 s early
    lines = [{"words": [w("Так", 10.0, 10.4)]}, {"words": [w("так", 20.0, 20.4)]}]
    second = [w("Так", 10.2, 10.6), w("так", 19.6, 19.9)]
    heard = [w("Так", 10.2, 10.6)]

    assert vote_priors(lines, second, heard, np.array([10.2]), {}) == [
        [pytest.approx((10.2, 10.6))],
        [(20.0, 20.4)],
    ]
