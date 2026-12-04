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
