import re

from dzhura_helper_bot.karaoke.subtitles import HIDE_AFTER, SHOW_AHEAD, build_ass


def _line(start: float, end: float) -> dict:
    return {"text": "слово", "words": [{"text": "слово", "start": start, "end": end}]}


def _secs(stamp: str) -> float:
    h, m, s = stamp.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def _events(lines: list[dict], style: str) -> list[tuple[float, float, int]]:
    """(show, hide, y) of the events of a style, in the order of the file."""
    out = []
    for row in build_ass(lines, 1280, 720, "t").splitlines():
        if not row.startswith("Dialogue:"):
            continue
        fields = row.split(",", 9)
        if fields[3] == style:
            y = re.search(r"\\pos\(\d+,(\d+)\)", fields[9])
            out.append((_secs(fields[1]), _secs(fields[2]), int(y.group(1)) if y else -1))
    return out


def test_a_line_hides_one_second_after_and_the_next_shows_three_before() -> None:
    first, second = _events([_line(3.2, 4.4), _line(9.0, 10.3)], "Lyric")
    assert first[1] <= 4.4 + HIDE_AFTER + 0.01
    assert second[0] >= 9.0 - SHOW_AHEAD - 0.01


def test_a_long_line_does_not_pull_the_next_one_early() -> None:
    _, second = _events([_line(3.0, 15.0), _line(20.0, 21.0)], "Lyric")
    assert second[0] >= 20.0 - SHOW_AHEAD - 0.01


def test_lines_in_one_slot_never_overlap() -> None:
    lines = [_line(4.0 + k, 4.9 + k) for k in range(6)]
    events = _events(lines, "Lyric")
    for a in range(len(events)):
        for b in range(a + 1, len(events)):
            if events[a][2] == events[b][2]:
                assert events[a][1] <= events[b][0] + 0.001


def test_a_line_never_hides_before_its_last_word_ends() -> None:
    lines = [_line(4.0 + k, 4.9 + k) for k in range(6)]
    for (_, hide, _), ln in zip(_events(lines, "Lyric"), lines, strict=True):
        assert hide >= ln["words"][-1]["end"]


def test_a_line_after_a_pause_still_gets_a_marker() -> None:
    markers = _events([_line(3.2, 4.4), _line(9.0, 10.3)], "Marker")
    assert len(markers) == 2


def test_a_line_waiting_for_a_late_next_line_still_hides_after_one_second() -> None:
    lines = [_line(4.0 + 4 * k, 5.0 + 4 * k) for k in range(4)]
    first = _events(lines, "Lyric")[0]
    assert first[1] <= 5.0 + HIDE_AFTER + 0.01
