from dzhura_helper_bot.karaoke.agree import in_doubt, move_agreed


def line(*words: tuple[str, float, float]) -> dict:
    return {"text": " ".join(w[0] for w in words), "words": [{"text": t, "start": s, "end": e} for t, s, e in words]}


def test_clean_song_is_not_in_doubt() -> None:
    heard = [{"text": "Раз", "start": 1.1, "end": 1.6}, {"text": "два", "start": 2.0, "end": 2.5}]
    assert not in_doubt([line(("Раз", 1.0, 1.5), ("два", 2.0, 2.5))], heard)


def test_a_word_far_from_whispers_mark_is_in_doubt() -> None:
    assert in_doubt([line(("Раз", 1.0, 1.5))], [{"text": "раз", "start": 2.0, "end": 2.5}])


def test_a_word_whisper_did_not_hear_is_not_in_doubt() -> None:
    assert not in_doubt([line(("Раз", 1.0, 1.5))], [{"text": "інше", "start": 1.0, "end": 1.5}])


def test_backing_in_brackets_is_not_judged() -> None:
    row = {"text": "Раз (два)", "words": line(("Раз", 1.0, 1.5), ("(два)", 3.0, 3.5))["words"]}
    heard = [{"text": "Раз", "start": 1.0, "end": 1.5}, {"text": "два", "start": 5.0, "end": 5.5}]
    assert not in_doubt([row], heard)


def marks(*rows: tuple[str, float]) -> list[dict]:
    return [{"text": t, "start": s, "end": s + 0.4} for t, s in rows]


def starts(lines: list[dict]) -> list[float]:
    return [w["start"] for ln in lines for w in ln["words"]]


def test_a_word_both_marks_put_later_moves_to_their_mean() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 2.0, 2.4), ("три", 6.0, 6.4))]
    moved = move_agreed(lines, marks(("два", 3.0)), marks(("два", 3.2)))
    assert starts(moved) == [1.0, 3.1, 6.0]
    assert moved[0]["words"][1]["end"] == 3.5  # the word keeps its length


def test_one_mark_alone_does_not_move_a_word() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 2.0, 2.4))]
    assert move_agreed(lines, marks(("два", 3.0)), marks(("два", 2.1))) is lines


def test_marks_that_disagree_with_each_other_do_not_move_a_word() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 2.0, 2.4))]
    assert move_agreed(lines, marks(("два", 3.0)), marks(("два", 4.0))) is lines


def test_a_move_never_crosses_the_next_word() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 2.0, 2.4), ("три", 3.0, 3.4))]
    assert move_agreed(lines, marks(("два", 3.2)), marks(("два", 3.2))) is lines


def test_a_move_over_two_seconds_is_not_made() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 2.0, 2.4))]
    assert move_agreed(lines, marks(("два", 5.0)), marks(("два", 5.0))) is lines


def test_bracketed_backing_is_not_moved() -> None:
    row = {"text": "Раз (два)", "words": line(("Раз", 1.0, 1.4), ("(два)", 2.0, 2.4))["words"]}
    assert move_agreed([row], marks(("два", 3.0)), marks(("два", 3.0))) == [row]
