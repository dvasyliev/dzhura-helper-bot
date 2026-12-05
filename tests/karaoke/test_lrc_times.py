import json

from pathlib import Path

import numpy as np
import pytest

import responses

from dzhura_helper_bot.karaoke.align import _realign_by_lrc
from dzhura_helper_bot.karaoke.karaoke import find_lyrics
from dzhura_helper_bot.karaoke.lrc_times import MIN_SHARE, add_times, lrc_offset, match_times, word_anchors, word_times
from dzhura_helper_bot.karaoke.lyrics import LRCLIB, Line, parse_lrc
from dzhura_helper_bot.karaoke.verify import check_lines

SYNCED = "[00:10.00] Раз два\n[00:14.00] Три чотири\n[00:18.00] П'ять шість\n[00:22.00] Сім вісім"


def untimed(*texts: str) -> list[Line]:
    return [{"text": t, "lrc_start": None} for t in texts]


def test_match_times_gives_each_matching_line_its_lrclib_start_and_keeps_the_text() -> None:
    lines = untimed("Раз, два!", "Три чотири", "П'ять шість", "Сім вісім")  # the site's own punctuation stays

    timed = match_times(lines, parse_lrc(SYNCED))

    assert [l["lrc_start"] for l in timed] == [10.0, 14.0, 18.0, 22.0]
    assert [l["text"] for l in timed] == [l["text"] for l in lines]


def test_match_times_times_lines_split_differently_by_the_word_each_lrc_line_starts_on() -> None:
    # ТЕХНО: Genius writes «Вона любила техно» as one line, LRCLIB as «Вона любила» and «Техно»
    synced = parse_lrc(
        "[00:00.09] Вона любила\n[00:01.69] Техно\n[00:04.07] А ми з хлопцями\n[00:05.50] не знали що це"
    )
    lines = untimed("Вона любила техно", "А ми з хлопцями не знали що це")

    anchors, share = word_anchors([ln["text"].split() for ln in lines], synced)

    assert anchors == {(0, 0): 0.09, (0, 2): 1.69, (1, 0): 4.07, (1, 4): 5.5}
    assert share == 1.0
    assert [ln["lrc_start"] for ln in match_times(lines, synced)] == [0.09, 4.07]


def test_word_anchors_leave_a_lone_common_word() -> None:
    # «А» alone in the middle of another text matches nothing: a run of two words or more is needed
    anchors, _ = word_anchors([["Зовсім", "інше", "А", "далі"]], parse_lrc("[00:01.00] А\n[00:02.00] Своє"))

    assert anchors == {}


def test_match_times_a_repeat_written_out_in_only_one_text() -> None:
    synced = parse_lrc("[00:10.00] Раз два\n[00:14.00] Приспів\n[00:18.00] Три\n[00:22.00] Приспів")
    written_out = untimed("Раз два", "Приспів", "Приспів", "Три", "Приспів")  # the site writes the repeat out

    timed = match_times(written_out, synced)

    starts = [l["lrc_start"] for l in timed]
    assert starts[0] == 10.0 and starts[3] == 18.0 and starts[4] == 22.0
    assert starts[1:3].count(None) == 1  # one of the two sung repeats has no time of its own
    assert [s for s in starts if s is not None] == sorted(s for s in starts if s is not None)


def test_match_times_leaves_a_text_alone_when_too_few_lines_match() -> None:
    lines = untimed("Раз два", "Зовсім інше", "Нічого спільного", "Ще інше")
    assert MIN_SHARE > 0.25
    assert match_times(lines, parse_lrc(SYNCED)) == lines


def test_match_times_times_the_lines_that_match_when_the_share_is_enough() -> None:
    lines = untimed("Раз два", "Три чотири", "Своє слово", "П'ять шість", "Сім вісім")  # 4 of 5

    starts = [l["lrc_start"] for l in match_times(lines, parse_lrc(SYNCED))]

    assert starts == [10.0, 14.0, None, 18.0, 22.0]


def test_add_times_asks_lrclib_once_and_remembers_the_answer(tmp_path: Path) -> None:
    asked: list[int] = []

    def find() -> dict:
        asked.append(1)
        return {"syncedLyrics": SYNCED}

    lines = untimed("Раз два", "Три чотири", "П'ять шість", "Сім вісім")
    first = add_times(str(tmp_path), lines, find)
    again = add_times(str(tmp_path), lines, lambda: {"syncedLyrics": ""})  # not asked: the folder remembers

    assert first == again and first[0]["lrc_start"] == 10.0 and len(asked) == 1
    assert json.loads((tmp_path / "lrclib.json").read_text(encoding="utf-8"))["synced"] == SYNCED


def test_add_times_leaves_lines_that_have_times_and_does_not_ask(tmp_path: Path) -> None:
    lines: list[Line] = [{"text": "Раз два", "lrc_start": 1.0}]
    assert add_times(str(tmp_path), lines, lambda: 1 / 0) == lines  # type: ignore[return-value]


def test_add_times_does_not_remember_an_lrclib_that_did_not_answer(tmp_path: Path) -> None:
    lines = untimed("Раз два")
    assert add_times(str(tmp_path), lines, lambda: "unreachable") == lines
    assert not (tmp_path / "lrclib.json").exists()


def test_add_times_remembers_a_song_lrclib_has_no_synced_lyrics_for(tmp_path: Path) -> None:
    lines = untimed("Раз два")
    assert add_times(str(tmp_path), lines, lambda: None) == lines
    assert json.loads((tmp_path / "lrclib.json").read_text(encoding="utf-8"))["synced"] == ""


@responses.activate
def test_add_times_through_the_lrclib_client(tmp_path: Path) -> None:
    meta = {"artist": "A", "track": "T", "title": "A - T", "duration": 30.0}
    responses.get(LRCLIB, json=[{"syncedLyrics": SYNCED, "plainLyrics": "Раз два", "duration": 30.0}])

    timed = add_times(str(tmp_path), untimed("Раз два", "Три чотири"), lambda: find_lyrics(meta, "uk"))

    assert [l["lrc_start"] for l in timed] == [10.0, 14.0]


def aligned_line(text: str, start: float, lrc: float | None) -> dict:
    return {"text": text, "lrc_start": lrc, "words": [{"text": text, "start": start, "end": start + 3.0, "score": 0.0}]}


def test_realign_by_lrc_works_with_lines_that_have_no_lrc_time() -> None:
    lines: list[Line] = [{"text": t, "lrc_start": s} for t, s in [("a", 10.0), ("b", None), ("c", 18.0), ("d", 22.0)]]
    aligned = [aligned_line("a", 10.1, 10.0), aligned_line("b", 14.0, None), aligned_line("c", 18.0, 18.0)]
    aligned.append(aligned_line("d", 22.0, 22.0))
    aligned[2]["words"][0]["end"], aligned[3]["words"][0]["end"] = 21.0, 30.0  # sung through, not crammed
    before = json.dumps(aligned)

    _realign_by_lrc(None, aligned, lines)  # type: ignore[arg-type]  # on place: no line is aligned again, no audio read

    assert json.dumps(aligned) == before


def test_realign_by_lrc_does_not_take_a_short_line_before_an_untimed_one_as_crammed() -> None:
    lines: list[Line] = [{"text": t, "lrc_start": s} for t, s in [("a", 10.0), ("b", None), ("c", 30.0)]]
    short = aligned_line("a", 10.0, 10.0)
    short["words"][0]["end"] = 10.5  # 0.5 s of an 8 s stretch: the stretch holds the untimed line as well
    aligned = [short, aligned_line("b", 14.0, None), aligned_line("c", 30.0, 30.0)]
    aligned[2]["words"][0]["end"] = 38.0

    _realign_by_lrc(None, aligned, lines)  # type: ignore[arg-type]

    assert aligned[0]["words"][0]["end"] == 10.5


def test_check_lines_checks_the_lines_that_have_an_lrc_time_when_others_have_none() -> None:
    def at(text: str, start: float) -> dict:
        return {"text": text, "words": [{"text": text, "start": start, "end": start + 1.0}]}

    lines = [at("a", 1.0), at("b", 3.0), at("c", 5.0), at("d", 15.0)]
    lrc = [
        {"text": "a", "lrc_start": 1.0},
        {"text": "b", "lrc_start": None},
        {"text": "c", "lrc_start": 5.0},
        {"text": "d", "lrc_start": 7.0},
    ]

    problems = check_lines(lines, lrc)

    assert [p.check for p in problems] == ["lrc-drift"] and "«d»" in problems[0].text


def test_lrc_offset_is_the_median_gap_from_lrclib_to_the_onsets_by_our_words() -> None:
    onsets = np.array([1.2, 5.3, 9.1])
    anchored = [(1.0, 1.25), (5.0, 5.2), (9.0, 9.0), (12.0, 12.4)]  # the last word has no onset near: its own start

    assert lrc_offset(anchored, onsets) == pytest.approx(0.25)


def test_word_times_move_the_anchors_by_the_offset() -> None:
    shown = [
        {
            "text": "Раз два",
            "words": [{"text": "Раз", "start": 10.3, "end": 10.6}, {"text": "два", "start": 10.7, "end": 11.0}],
        }
    ]
    synced = parse_lrc("[00:10.00] Раз\n[00:10.50] два")

    assert word_times(shown, synced, np.array([10.3, 10.8])) == {(0, 0): 10.3, (0, 1): 10.8}
