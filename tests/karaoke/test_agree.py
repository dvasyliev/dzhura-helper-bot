import json
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.agree import (
    hums_late,
    hums_off,
    in_doubt,
    join_split,
    move_agreed,
    move_agreed_lines,
    snap_lines,
    start_at_voice,
    start_hums_at_voice,
)
from dzhura_helper_bot.karaoke.align import is_vocalise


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


def test_a_word_both_marks_end_earlier_ends_at_their_mean() -> None:
    # ТЕХНО 1:20: «танцював» held 0.6 s past where both other models end it, over the backing «(і танцював!)»
    lines = [line(("і", 77.38, 77.48), ("танцював", 77.56, 78.96), ("А", 79.28, 79.38))]
    second = [{"text": "танцював", "start": 77.58, "end": 78.32}]
    heard = [{"text": "танцював", "start": 77.46, "end": 78.28}]
    moved = move_agreed(lines, second, heard)
    assert moved[0]["words"][1] == {"text": "танцював", "start": 77.56, "end": 78.3}


def test_bracketed_backing_is_not_moved() -> None:
    row = {"text": "Раз (два)", "words": line(("Раз", 1.0, 1.4), ("(два)", 2.0, 2.4))["words"]}
    assert move_agreed([row], marks(("два", 3.0)), marks(("два", 3.0))) == [row]


def test_a_line_squeezed_before_its_singing_takes_the_second_aligners_times() -> None:
    data = json.loads((Path(__file__).parent / "fixtures" / "steps" / "010_teresa_early_line.json").read_text())
    moved = move_agreed_lines(data["lines"], data["second"], data["heard"])
    assert [w["start"] for w in moved[1]["words"]] == [30.02, 30.48, 30.7, 30.76, 31.3, 32.02, 32.52, 33.12]
    assert moved[1]["words"][-1]["end"] == 33.54
    assert [moved[k] for k in (0, 2, 3)] == [data["lines"][k] for k in (0, 2, 3)]


def test_a_line_with_one_agreed_word_off_is_not_moved() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 1.5, 1.9))]
    second, heard = marks(("Раз", 3.0), ("два", 3.5)), marks(("Раз", 3.0), ("Два", 1.5))
    assert move_agreed_lines(lines, second, heard) is lines


def test_a_line_move_that_crosses_the_next_line_is_not_made() -> None:
    lines = [line(("Раз", 1.0, 1.4), ("два", 1.5, 1.9)), line(("три", 3.6, 4.0))]
    both = marks(("Раз", 3.0), ("два", 3.5))
    assert move_agreed_lines(lines, both, both) is lines


def test_a_line_with_backing_is_not_moved_as_a_whole() -> None:
    row = {"text": "Раз два (три)", "words": line(("Раз", 1.0, 1.4), ("два", 1.5, 1.9), ("(три)", 2.0, 2.4))["words"]}
    both = marks(("Раз", 3.0), ("два", 3.5))
    assert move_agreed_lines([row], both, both) == [row]


def test_snap_leaves_a_line_with_one_word_heard_elsewhere() -> None:
    lines = [line(("Раз", 1.0, 1.5), ("два", 2.0, 2.5))]
    heard = [{"text": "раз", "start": 5.0, "end": 5.5}, {"text": "три", "start": 6.0, "end": 6.5}]
    assert snap_lines(lines, heard) is lines


def test_snap_leaves_lines_where_whisper_hears_them() -> None:
    lines = [line(("Раз", 1.0, 1.5), ("два", 2.0, 2.5))]
    heard = [{"text": "раз", "start": 1.1, "end": 1.6}, {"text": "два", "start": 2.1, "end": 2.6}]
    assert snap_lines(lines, heard) is lines


def test_snap_drops_a_move_that_crosses_a_line_and_keeps_the_rest() -> None:
    # ІКОНА 1:03: Whisper wrote «Просто знайомий» twice, and the first pairing would put the line over the one before.
    lines = [
        line(("Раз", 1.0, 1.5), ("два", 2.0, 2.5)),
        line(("Три", 3.0, 3.5)),
        line(("П'ять", 10.0, 10.5), ("шість", 11.0, 11.5)),
    ]
    heard = [
        {"text": "раз", "start": 3.5, "end": 3.9},
        {"text": "два", "start": 4.0, "end": 4.4},
        {"text": "п'ять", "start": 7.0, "end": 7.4},
        {"text": "шість", "start": 8.0, "end": 8.4},
    ]
    out = snap_lines(lines, heard)
    assert out[:2] == lines[:2]
    assert out[2]["words"][0]["start"] == 7.0


def test_vocalise_is_one_letter_held() -> None:
    assert is_vocalise(line(("У-у-у-у,", 0, 1), ("м-м", 1, 2))["words"])
    assert not is_vocalise(line(("У", 0, 1), ("мене", 1, 2))["words"])
    assert not is_vocalise(
        line(
            ("У", 0, 1),
        )["words"]
    )  # a word of one letter, not a held one


def test_hums_off_flags_a_vocalise_lit_away_from_where_its_letter_is_heard() -> None:
    lines = [{"text": "У-у-у-у-у", "words": [{"text": "У-у-у-у-у", "start": 36.9, "end": 37.8}]}]
    heard = [{"text": "У-у-у-у!", "start": 34.1, "end": 36.8}]

    assert [at for at, _ in hums_off(lines, heard)] == [36.9]
    assert hums_off(lines, [{**heard[0], "start": 36.6}]) == []
    assert hums_off(lines, heard, skip={0}) == []  # a line on its held note: the note times it (held.py)


def test_a_line_split_over_two_repeats_joins_the_part_the_other_model_agrees_with() -> None:
    # ШОВКОВИЦЯ 2:26: «Ой, що» at 146 s, «це коїться» at 168 s; the second aligner has the whole line at 168
    lines = [
        line(("Рана", 143.9, 145.6)),
        line(("Ой,", 145.96, 146.06), ("що", 146.06, 147.46), ("це", 167.92, 168.02), ("коїться", 168.12, 168.72)),
        line(("Ой,", 169.0, 169.1)),
    ]
    marks = [
        m for ln in [line(("що", 167.68, 167.8), ("це", 167.96, 168.0), ("коїться", 168.1, 168.6))] for m in ln["words"]
    ]
    joined = join_split(lines, marks)
    assert [(w["start"], w["end"]) for w in joined[1]["words"]] == [
        (166.42, 166.52),
        (166.52, 167.92),
        (167.92, 168.02),
        (168.12, 168.72),
    ]


def test_a_split_line_stays_when_the_other_model_agrees_with_neither_part() -> None:
    lines = [line(("Раз", 1.0, 1.5), ("два", 10.0, 10.5))]
    assert join_split(lines, []) is lines


def voice(*spans: tuple[float, float], length: float = 30.0) -> np.ndarray:
    voiced = np.zeros(int(length * 20), bool)
    for a, b in spans:
        voiced[int(a * 20) : int(b * 20)] = True
    return voiced


def test_a_word_begun_over_silence_starts_where_the_second_aligner_hears_it() -> None:
    # ТЕХНО 0:17: «Вона» began 1.1 s before the voice, where the second aligner starts it
    lines = [line(("змішав", 13.98, 14.68)), line(("Вона", 14.88, 16.23), ("любила", 16.4, 17.0))]
    second = [{"text": "Вона", "start": 15.98, "end": 16.22}]
    moved = start_at_voice(lines, second, voice((10.0, 14.9), (15.9, 18.0)))
    assert moved[1]["words"][0] == {"text": "Вона", "start": 15.98, "end": 16.23}


def test_a_word_whose_silence_is_at_its_end_keeps_its_start() -> None:
    lines = [line(("Вона", 14.88, 16.23))]
    second = [{"text": "Вона", "start": 15.5, "end": 15.7}]
    assert start_at_voice(lines, second, voice((14.8, 15.0), (15.5, 15.7))) is lines


def test_a_word_begun_in_the_voice_keeps_its_start() -> None:
    lines = [line(("Вона", 14.88, 16.23))]
    second = [{"text": "Вона", "start": 15.98, "end": 16.22}]
    assert start_at_voice(lines, second, voice((14.8, 16.3))) is lines


def test_a_hum_lit_inside_its_voice_starts_where_that_voice_begins() -> None:
    # ШОВКОВИЦЯ 0:08: the second «Ой, йо-йо-йой» sung from 5.45, lit at 7.64; Whisper hears no hum there
    lines = [line(("Ой,", 0.22, 2.17), ("йо-йо-йой", 2.42, 3.47)), line(("Ой,", 7.64, 7.79), ("йо-йо-йой", 7.84, 8.64))]
    voiced = voice((0.15, 3.8), (5.45, 9.2))

    assert hums_late(lines, [], voiced) == {1: 5.45}
    started = start_hums_at_voice(lines, [], voiced)
    assert (started[1]["words"][0]["start"], started[1]["words"][-1]["end"]) == (5.45, 8.64)


def test_a_hum_whose_voice_began_in_the_line_before_keeps_its_start() -> None:
    lines = [line(("Рана", 0.5, 3.0)), line(("Ой,", 4.0, 4.5), ("йо-йо-йой", 4.5, 6.0))]
    voiced = voice((0.4, 6.2))

    assert start_hums_at_voice(lines, [], voiced) is lines


def test_a_hum_whisper_hears_is_left_to_its_heard_place() -> None:
    lines = [line(("Рана", 0.5, 3.0)), line(("Ой,", 7.64, 7.79), ("йо-йо-йой", 7.84, 8.64))]
    heard = [{"text": "Ой-ой-ой", "start": 7.6, "end": 8.6}]

    assert start_hums_at_voice(lines, heard, voice((0.4, 3.0), (5.45, 9.2))) is lines
