import json
from pathlib import Path

from dzhura_helper_bot.karaoke.align import lead
from dzhura_helper_bot.karaoke.agree import hums_on_words, in_doubt, is_vocalise, move_agreed, snap_lines
from dzhura_helper_bot.karaoke.backing import split_backing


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


def test_snap_puts_lines_a_slot_late_where_whisper_hears_them() -> None:
    """ІКОНА 2:45–3:05: «У-у-у-у» unheard took the place of «Просто знайомі», each line after it one slot late."""
    song = json.loads((Path(__file__).parent / "fixtures" / "ikona_hum.json").read_text(encoding="utf-8"))
    out = snap_lines(song["lines"], song["heard"])
    starts = [ln["words"][0]["start"] for ln in out]
    assert out[0] == song["lines"][0]  # «Що ми просто знайомі» was right
    assert abs(starts[2] - 168.8) < 0.2  # «Просто знайомі»
    assert abs(starts[4] - 173.34) < 0.2
    assert abs(starts[5] - 177.5) < 0.2  # «Для неї я просто знайомий»
    assert out[7] == song["lines"][7]  # the last «Просто знайомі» was right
    for k in (1, 3, 6):  # each «У-у-у-у» fills the pause up to the next line
        hum, nxt = out[k]["words"][0], out[k + 1]["words"][0]
        assert hum["end"] == nxt["start"]
        assert hum["start"] == lead(out[k - 1])["words"][-1]["end"]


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


def test_hums_flags_a_vocalise_lit_where_the_next_line_is_sung() -> None:
    # ІКОНА, 2:48–3:03: the unheard «У-у-у-у» took «Просто знайомі»'s place and every line after it ran a slot late.
    song = json.loads(Path(__file__).parent.joinpath("fixtures", "ikona_hum.json").read_text(encoding="utf-8"))
    flagged = hums_on_words(split_backing(song["lines"]), song["heard"])
    assert [round(at) for at, _ in flagged] == [169]
    assert hums_on_words(split_backing(snap_lines(song["lines"], song["heard"])), song["heard"]) == []
