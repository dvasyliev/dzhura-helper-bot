from dzhura_helper_bot.karaoke.adlibs import add_adlibs


def row(text: str, start: float, singer: int = 1) -> dict:
    return {
        "text": text,
        "singer": singer,
        "lrc_start": None,
        "words": [{"text": text, "start": start, "end": start + 1.0, "score": None}],
    }


def heard(*rows: tuple[str, float, float]) -> list[dict]:
    return [{"text": t, "start": s, "end": e} for t, s, e in rows]


def test_an_empty_stretch_gets_a_line_from_what_whisper_heard_there() -> None:
    # Смарагдове небо 0:08: six seconds of singing with no line
    lines = [row("Раз", 2.0, singer=2), row("Два", 20.0)]
    out = add_adlibs(lines, [(8.0, 14.0)], heard(("а-а", 8.2, 9.0), ("о-о", 9.5, 11.0), ("інше", 30.0, 31.0)))
    assert [ln["text"] for ln in out] == ["Раз", "а-а о-о", "Два"]
    assert out[1]["adlib"] is True and out[1]["singer"] == 2
    assert out[1]["words"][0] == {"text": "а-а", "start": 8.2, "end": 9.0, "score": None}


def test_a_long_gap_starts_another_line() -> None:
    out = add_adlibs([row("Раз", 0.0)], [(5.0, 20.0)], heard(("а", 5.0, 5.5), ("о", 12.0, 12.5)))
    assert [ln["text"] for ln in out[1:]] == ["а", "о"]


def test_nothing_heard_in_the_span_adds_nothing() -> None:
    lines = [row("Раз", 2.0)]
    assert add_adlibs(lines, [(8.0, 14.0)], heard(("...", 8.0, 9.0))) is lines


def test_ad_libs_from_an_earlier_run_are_replaced_not_doubled() -> None:
    first = add_adlibs([row("Раз", 2.0)], [(8.0, 14.0)], heard(("а", 8.0, 9.0)))
    again = add_adlibs(first, [(8.0, 14.0)], heard(("а", 8.0, 9.0)))
    assert [ln["text"] for ln in again] == ["Раз", "а"]


def test_a_line_holds_at_most_eight_words_and_every_word_lasts_a_tenth() -> None:
    marks = [(f"а{i}", 8.0 + i * 0.3, 8.0 + i * 0.3) for i in range(9)]
    out = add_adlibs([row("Раз", 2.0)], [(8.0, 14.0)], heard(*marks))
    assert [len(ln["words"]) for ln in out[1:]] == [8, 1]
    assert all(w["end"] >= w["start"] + 0.1 for ln in out[1:] for w in ln["words"])


def test_the_singer_is_zero_when_no_line_comes_before() -> None:
    out = add_adlibs([row("Раз", 20.0)], [(2.0, 8.0)], heard(("а", 2.0, 3.0)))
    assert out[0]["singer"] == 0


def test_an_ad_lib_word_ends_no_later_than_its_span() -> None:
    out = add_adlibs([row("Раз", 2.0)], [(8.0, 10.0)], heard(("а-а", 9.0, 12.0)))
    assert out[1]["words"][0]["end"] == 10.0


def test_words_whisper_was_unsure_of_are_not_ad_libs() -> None:
    words = [
        {"text": "дякую", "start": 8.0, "end": 9.0, "probability": 0.1},
        {"text": "а-а", "start": 9.5, "end": 10.0, "probability": 0.9},
        {"text": "о-о", "start": 10.5, "end": 11.0},  # a listen.json from before: no probability
    ]
    out = add_adlibs([row("Раз", 2.0)], [(8.0, 14.0)], words)
    assert [w["text"] for w in out[1]["words"]] == ["а-а", "о-о"]


def test_a_heard_word_begun_before_the_span_is_shown_when_no_line_sings_it() -> None:
    # ШОВКОВИЦЯ 1:32: «Ой-йой-йой-йой» starts 0.8 s after the last line ends, the stretch with no line a little later
    lines = [row("Рана", 89.98), row("Ой", 97.0)]
    out = add_adlibs(lines, [(92.5, 96.1)], heard(("загоїться", 90.4, 91.0), ("Ой-йой-йой-йой", 91.76, 96.44)))
    assert [ln["text"] for ln in out] == ["Рана", "Ой-йой-йой-йой", "Ой"]
    assert out[1]["words"][0]["start"] == 91.76


def test_a_heard_word_goes_to_one_stretch_only() -> None:
    # ШОВКОВИЦЯ 2:35: a hum heard over two stretches with no line was shown twice
    out = add_adlibs([row("Раз", 0.0)], [(150.0, 156.5), (157.0, 163.0)], heard(("Ой-ой-ой-ой", 155.86, 162.86)))
    assert [ln["text"] for ln in out[1:]] == ["Ой-ой-ой-ой"]


def test_a_repeat_of_a_lyric_line_is_shown_in_the_lyrics_words() -> None:
    # ШОВКОВИЦЯ 2:26: the chorus sung once more than the lyrics write it, Whisper hearing «цикоються»
    lines = [row("Ой, що це коїться", 120.0), row("Рана ніяк не загоїться", 130.0), row("Кінець", 170.0)]
    out = add_adlibs(
        lines,
        [(145.0, 156.0)],
        heard(
            ("ой,", 145.84, 146.04),
            ("що", 146.14, 146.2),
            ("цикоються,", 146.2, 146.98),
            ("ла", 150.0, 150.4),
            ("рана", 154.4, 154.94),
            ("ніяк", 154.94, 155.46),
            ("не", 155.46, 155.62),
            ("загоїться.", 155.62, 155.86),
        ),
    )
    added = [ln for ln in out if ln.get("adlib")]
    assert [ln["text"] for ln in added] == ["Ой, що це коїться", "ла", "Рана ніяк не загоїться"]
    assert [w["text"] for w in added[0]["words"]] == ["Ой,", "що", "це", "коїться"]
    assert (added[0]["words"][0]["start"], added[0]["words"][-1]["end"]) == (145.84, 146.98)


def test_stretches_a_short_pause_apart_are_one_stretch() -> None:
    # Сексуальна 3:41: a chorus line sung over two stretches 0.2 s apart lost its last word to the second one
    lines = [row("Сексуальна, небезпечна, та беззаперечна", 176.0), row("Кінець", 250.0)]
    out = add_adlibs(
        lines,
        [(220.6, 225.4), (225.6, 236.0)],
        heard(
            ("Сексуальна,", 221.66, 222.7),
            ("небезпечна,", 222.7, 223.9),
            ("та", 225.3, 225.8),
            ("беззаперечна", 225.82, 227.0),
        ),
    )
    assert [ln["text"] for ln in out if ln.get("adlib")] == ["Сексуальна, небезпечна, та беззаперечна"]
