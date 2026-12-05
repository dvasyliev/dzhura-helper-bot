from dzhura_helper_bot.karaoke.ass_checks import ass_notes

HEAD = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"


def _line(show: str, hide: str, body: str, y: int = 560) -> str:
    return f"Dialogue: 2,{show},{hide},Lyric,,0,0,0,,{{\\an2\\pos(640,{y})\\fad(150,150)}}{body}\n"


def _ids(ass: str) -> list[str]:
    return [p.check for p in ass_notes(HEAD + ass)]


GOOD = _line("0:00:01.00", "0:00:06.00", "{\\k100}{\\kf100}Hello {\\k50}{\\kf100}world")


def test_a_well_formed_line_has_no_notes() -> None:
    assert _ids(GOOD) == []


def test_fill_order_flags_a_negative_duration() -> None:
    assert _ids(_line("0:00:01.00", "0:00:06.00", "{\\k100}{\\kf-20}Hello")) == ["fill-order"]


def test_fill_order_flags_a_fill_that_runs_past_the_hide() -> None:
    assert _ids(_line("0:00:01.00", "0:00:03.00", "{\\k100}{\\kf300}Hello")) == ["fill-order"]


def test_fill_gap_flags_a_filled_pause_between_words() -> None:
    assert _ids(_line("0:00:01.00", "0:00:08.00", "{\\kf100}Hello{\\kf50} {\\kf100}world")) == ["fill-gap"]


def test_fill_gap_leaves_a_short_filled_space() -> None:
    assert _ids(_line("0:00:01.00", "0:00:08.00", "{\\kf100}Hello{\\kf20} {\\kf100}world")) == []


def test_short_show_flags_a_line_on_screen_under_1_2_s() -> None:
    assert _ids(_line("0:00:01.00", "0:00:02.00", "{\\kf50}Hi")) == ["short-show"]


def test_short_show_leaves_1_2_s() -> None:
    assert _ids(_line("0:00:01.00", "0:00:02.20", "{\\kf50}Hi")) == []


def test_slot_overlap_flags_a_line_shown_before_the_one_it_replaces_has_filled() -> None:
    first = _line("0:00:01.00", "0:00:09.00", "{\\kf500}Hello")  # fills until 6.00
    second = _line("0:00:04.00", "0:00:09.00", "{\\kf100}Again")
    assert "slot-overlap" in _ids(first + second)


def test_slot_overlap_leaves_another_slot_and_a_finished_fill() -> None:
    first = _line("0:00:01.00", "0:00:09.00", "{\\kf500}Hello")
    other_slot = _line("0:00:04.00", "0:00:09.00", "{\\kf100}Again", y=640)
    after = _line("0:00:06.20", "0:00:09.00", "{\\kf100}Again")
    assert _ids(first + other_slot + after) == []


def test_flash_flags_a_long_word_that_jumps() -> None:
    assert _ids(_line("0:00:01.00", "0:00:08.00", "{\\k150}Hello")) == ["flash"]


def test_flash_leaves_a_long_fill_and_a_waiting_k() -> None:
    assert _ids(_line("0:00:01.00", "0:00:08.00", "{\\k150}{\\kf150}Hello")) == []
