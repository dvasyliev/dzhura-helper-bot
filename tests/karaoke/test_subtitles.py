import re

from dzhura_helper_bot.karaoke.subtitles import (
    HIDE_AFTER,
    LYRIC_MAX,
    LYRIC_MIN,
    SHOW_AHEAD,
    TITLE_MAX,
    TITLE_MIN,
    build_ass,
    text_width,
)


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


# The title card of «Порнофильмы, Котляров Владимир Андреевич — Это пройдёт» ran off both edges of the frame.
LONG_ARTIST = "Порнофильмы, Котляров Владимир Андреевич"


def _title(title: str) -> tuple[int, list[str]]:
    """(font size, lines) of the title card."""
    ass = build_ass([_line(10.0, 11.0)], 1280, 720, title)
    size = int(re.findall(r"Style: Title,Arial,(\d+)", ass)[0])
    text = next(r.split(",", 9)[9] for r in ass.splitlines() if r.startswith("Dialogue:") and ",Title," in r)
    fs = re.search(r"\\fs(\d+)", text)
    return int(fs.group(1)) if fs else size, re.sub(r"\{[^}]*\}", "", text).split("\\N")


def test_the_title_puts_the_artist_and_the_song_on_their_own_lines() -> None:
    _, lines = _title("Nirvana — Smells Like Teen Spirit")
    assert lines == ["Nirvana", "Smells Like Teen Spirit"]


def test_a_short_title_keeps_the_largest_size() -> None:
    assert _title("Шугар — Олєг")[0] == TITLE_MAX


def test_a_long_title_fits_the_frame() -> None:
    size, lines = _title(f"{LONG_ARTIST} — Это пройдёт")
    assert TITLE_MIN <= size <= TITLE_MAX
    assert all(text_width(ln, size) <= 1280 - 80 for ln in lines)
    assert " ".join(lines) == f"{LONG_ARTIST} Это пройдёт"


def test_a_very_long_list_of_artists_wraps_at_the_smallest_size() -> None:
    artists = "O.Torvald, Е.Галич, Д.Мизюк, Я.Вильчик, Р.Кальмук, В.Карпяк, Н.Райда, Іван Дорн, Jerry Heil"
    size, lines = _title(f"{artists} — Радіомережі")
    assert size == TITLE_MIN
    assert len(lines) >= 3
    assert all(text_width(ln, size) <= 1280 - 80 for ln in lines)


def _words_line(text: str, start: float) -> dict:
    words = [{"text": w, "start": start + k * 0.4, "end": start + k * 0.4 + 0.35} for k, w in enumerate(text.split())]
    return {"text": text, "words": words}


def _lyrics(lines: list[dict]) -> list[tuple[int, str]]:
    """(font size, text) of each Lyric event."""
    ass = build_ass(lines, 1280, 720, "t")
    size = int(re.findall(r"Style: Lyric,Arial,(\d+)", ass)[0])
    out = []
    for row in ass.splitlines():
        if row.startswith("Dialogue:") and ",Lyric," in row:
            text = row.split(",", 9)[9]
            fs = re.search(r"\\fs(\d+)", text)
            out.append((int(fs.group(1)) if fs else size, re.sub(r"\{[^}]*\}", "", text)))
    return out


def test_a_somewhat_long_line_shrinks_but_stays_one_line() -> None:
    text = "Я буду чекати на тебе на даху до самого ранку"
    [(size, shown)] = _lyrics([_words_line(text, 10.0)])
    assert LYRIC_MIN <= size < LYRIC_MAX
    assert shown == text


def test_a_line_too_long_for_the_smallest_size_is_split_in_two() -> None:
    text = "Я буду чекати на тебе на даху до самого ранку і навіть тоді коли зійде сонце над містом"
    shown = _lyrics([_words_line(text, 10.0)])
    assert len(shown) == 2
    assert " ".join(t for _, t in shown) == text
    assert all(size >= LYRIC_MIN and text_width(t, size) <= 1280 - 80 for size, t in shown)


def test_a_shrunk_line_fits_though_the_font_widens_unevenly() -> None:
    # ТЕХНО 0:10: shrunk in proportion to its width it came out at 56 px and 1208 px wide in 1200
    text = "А я був осторонь і алкоголь зі сльозами змішав"
    [(size, shown)] = _lyrics([_words_line(text, 10.0)])
    assert shown == text
    assert text_width(text, size) <= 1280 - 80


def _lyric_text(word: dict) -> str:
    return next(
        r.split(",", 9)[9]
        for r in build_ass([{"text": word["text"], "words": [word]}], 1280, 720, "t").splitlines()
        if ",Lyric," in r
    )


def test_a_word_with_syllables_fills_each_syllable_from_its_start() -> None:
    text = _lyric_text({"text": "змішав", "start": 10.0, "end": 12.0, "syllables": [10.0, 10.4]})

    assert text.endswith(r"{\kf40}змі{\kf160}шав")


def test_syllables_that_do_not_fit_the_word_fill_it_whole() -> None:
    text = _lyric_text({"text": "змішав", "start": 10.0, "end": 12.0, "syllables": [10.2, 10.4]})

    assert text.endswith(r"{\kf200}змішав")
