import numpy as np
import pytest

from dzhura_helper_bot.karaoke.vote import off_median, unsure, vote_notes, votes


def w(text: str, start: float, end: float) -> dict:
    return {"text": text, "start": start, "end": end}


def test_the_two_ctc_aligners_vote_as_one_mark_at_the_start_and_two_at_the_end() -> None:
    ours = [w("слово", 10.0, 10.6)]
    second = [w("слово", 10.2, 10.8)]
    heard = [w("слово", 10.5, 11.0)]

    (vote,) = votes(ours, second, heard)

    assert vote.marks == 2
    assert (vote.start, vote.end) == (pytest.approx(10.3), pytest.approx(10.8))


def test_the_second_aligner_and_whisper_outvote_our_end() -> None:
    # Комети 1:27: we hold «Комети» to the next line at 93.78; both other marks end it at 91.7
    (vote,) = votes([w("Комети", 87.24, 93.78)], [w("Комети", 87.26, 91.7)], [w("Комети.", 90.88, 91.7)])

    assert vote.end == pytest.approx(91.7)


def test_the_onset_and_the_lrclib_time_vote_at_the_start() -> None:
    ours = [w("А", 4.34, 4.44)]
    second = [w("А", 4.32, 4.44)]
    heard = [w("А", 3.9, 4.4)]

    (vote,) = votes(ours, second, heard, np.array([3.86, 6.0]), {0: 3.88})

    assert vote.marks == 4
    assert vote.start == pytest.approx(3.89)


def test_the_onset_nearest_whisper_votes_when_whisper_is_near_our_word() -> None:
    # ТЕХНО 0:10: «А» is sung at 10.37; the CTC aligners put it at 10.73
    (vote,) = votes([w("А", 10.74, 10.8)], [w("А", 10.72, 10.74)], [w("А", 10.32, 10.8)], np.array([10.37, 10.69]))

    assert vote.start == pytest.approx(10.37)


def test_the_onset_nearest_our_word_votes_when_whisper_is_far() -> None:
    # ШОВКОВИЦЯ 1:30: Whisper puts «Рана» 0.7 s early; it is sung at 89.96
    (vote,) = votes(
        [w("Рана", 89.96, 90.2)], [w("Рана", 89.96, 90.2)], [w("Рана", 89.24, 90.2)], np.array([89.7, 89.92])
    )

    assert vote.start == pytest.approx(89.92)


def test_an_onset_over_half_a_second_away_does_not_vote() -> None:
    (vote,) = votes([w("слово", 10.0, 10.6)], [], [w("слово", 10.1, 10.7)], np.array([9.2, 11.0]))

    assert vote.marks == 2


def test_a_mark_without_the_word_does_not_vote() -> None:
    (vote,) = votes([w("слово", 10.0, 10.6)], [w("інше", 10.0, 10.6)], [w("слово", 10.4, 10.8)])

    assert (vote.marks, vote.start) == (2, pytest.approx(10.2))


def test_the_same_word_far_away_is_another_repeat_and_does_not_vote() -> None:
    (vote,) = votes([w("слово", 10.0, 10.6)], [], [w("слово", 30.0, 30.6)])

    assert vote.marks == 1


def test_the_spread_is_the_widest_gap_between_marks_at_the_start_or_the_end() -> None:
    (vote,) = votes([w("слово", 10.0, 10.5)], [w("слово", 10.0, 10.5)], [w("слово", 10.2, 11.2)])

    assert vote.spread == pytest.approx(0.7)


def test_unsure_words_are_those_with_a_spread_over_a_third_of_a_second() -> None:
    ours = [w("так", 1.0, 1.4), w("ні", 3.0, 3.4)]
    heard = [w("так", 1.0, 1.4), w("ні", 3.5, 3.9)]

    assert [v.word["text"] for v in unsure(votes(ours, [], heard))] == ["ні"]


def test_the_check_flags_a_word_the_other_marks_put_over_half_a_second_away() -> None:
    ours = [w("слово", 10.0, 10.6)]
    heard = [w("слово", 11.1, 11.7)]

    assert [v.word["text"] for v in off_median(votes(ours, [], heard, np.array([10.45]), {0: 11.05}))] == ["слово"]


def test_the_check_needs_three_marks() -> None:
    assert off_median(votes([w("слово", 10.0, 10.6)], [], [w("слово", 12.0, 12.6)])) == []


def test_the_check_leaves_a_word_within_half_a_second() -> None:
    ours = [w("слово", 10.0, 10.6)]

    assert off_median(votes(ours, [], [w("слово", 10.45, 11.0)], np.array([10.4]), {0: 10.4})) == []


def test_notes_are_shown_in_video_time_and_take_lrclib_by_line_and_word() -> None:
    lines = [{"text": "раз слово", "words": [w("раз", 9.0, 9.5), w("слово", 10.0, 10.6)]}]
    heard = [w("слово", 11.1, 11.7)]

    (note,) = vote_notes(lines, [], heard, 2.0, np.array([10.45]), {(0, 1): 11.0})

    assert (note.check, note.at) == ("vote", 12.0)
