import pytest

from dzhura_helper_bot.karaoke.vote import off_median, unsure, votes, vote_notes


def w(text: str, start: float, end: float) -> dict:
    return {"text": text, "start": start, "end": end}


def test_the_vote_of_a_word_is_the_median_of_its_marks() -> None:
    ours = [w("слово", 10.0, 10.6)]
    second = [w("слово", 10.2, 10.7)]
    heard = [w("слово", 10.1, 10.9)]

    (vote,) = votes(ours, [second, heard])

    assert (vote.start, vote.end, vote.marks) == (10.1, 10.7, 3)


def test_a_mark_without_the_word_does_not_vote() -> None:
    (vote,) = votes([w("слово", 10.0, 10.6)], [[w("інше", 10.0, 10.6)], [w("слово", 10.4, 10.8)]])

    assert (vote.marks, vote.start) == (2, pytest.approx(10.2))


def test_the_same_word_far_away_is_another_repeat_and_does_not_vote() -> None:
    (vote,) = votes([w("слово", 10.0, 10.6)], [[w("слово", 30.0, 30.6)], [w("слово", 10.1, 10.7)]])

    assert vote.marks == 2


def test_the_spread_is_the_widest_gap_between_marks_at_the_start_or_the_end() -> None:
    (vote,) = votes([w("слово", 10.0, 10.5)], [[w("слово", 10.1, 11.2)], [w("слово", 10.2, 10.6)]])

    assert vote.spread == pytest.approx(0.7)


def test_unsure_words_are_those_with_a_spread_over_a_third_of_a_second() -> None:
    ours = [w("так", 1.0, 1.4), w("ні", 3.0, 3.4)]
    second = [w("так", 1.1, 1.5), w("ні", 3.5, 3.9)]
    heard = [w("так", 1.0, 1.4), w("ні", 3.1, 3.5)]

    assert [v.word["text"] for v in unsure(votes(ours, [second, heard]))] == ["ні"]


def test_the_check_flags_a_word_two_marks_put_over_half_a_second_away() -> None:
    ours = [w("слово", 10.0, 10.6)]
    second = [w("слово", 11.0, 11.6)]
    heard = [w("слово", 11.1, 11.7)]

    assert [v.word["text"] for v in off_median(votes(ours, [second, heard]))] == ["слово"]


def test_the_check_flags_an_end_alone() -> None:
    ours = [w("слово", 10.0, 12.0)]
    second = [w("слово", 10.0, 10.6)]
    heard = [w("слово", 10.1, 10.7)]

    assert len(off_median(votes(ours, [second, heard]))) == 1


def test_the_check_leaves_a_word_the_other_marks_split_over() -> None:
    ours = [w("слово", 10.0, 10.6)]
    second = [w("слово", 9.0, 9.6)]
    heard = [w("слово", 11.0, 11.6)]

    assert off_median(votes(ours, [second, heard])) == []


def test_the_check_needs_three_marks() -> None:
    assert off_median(votes([w("слово", 10.0, 10.6)], [[w("слово", 12.0, 12.6)], []])) == []


def test_the_check_leaves_a_word_within_half_a_second() -> None:
    ours = [w("слово", 10.0, 10.6)]

    assert off_median(votes(ours, [[w("слово", 10.4, 11.0)], [w("слово", 10.45, 11.0)]])) == []


def test_notes_are_shown_in_video_time() -> None:
    lines = [{"text": "слово", "words": [w("слово", 10.0, 10.6)]}]
    second = [w("слово", 11.0, 11.6)]
    heard = [w("слово", 11.1, 11.7)]

    (note,) = vote_notes(lines, second, heard, 2.0)

    assert (note.check, note.at) == ("vote", 12.0)
