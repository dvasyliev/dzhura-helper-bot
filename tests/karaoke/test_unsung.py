from dzhura_helper_bot.karaoke.unsung import cut_unsung, unsung_tails


def line(text: str, start: float, step: float = 0.5) -> dict:
    words = [{"text": t, "start": start + i * step, "end": start + i * step + 0.4} for i, t in enumerate(text.split())]
    return {"text": text, "singer": 0, "lrc_start": None, "words": words}


def heard(*rows: tuple[str, float]) -> list[dict]:
    return [{"text": t, "start": s, "end": s + 0.4} for t, s in rows]


LINES = [line("Ой, зацвіла шовковиця на околицях", 10.0), line("Не заспокоїться серце", 13.0)]


def test_last_words_whisper_skips_between_two_heard_words_are_not_sung() -> None:
    # ШОВКОВИЦЯ 2:20: «…шовковиця», then at once «не заспокоїться»; the lyrics have «на околицях» between
    marks = heard(("ой,", 10.0), ("зацвіла", 10.5), ("шовковиця,", 11.0), ("не", 12.9), ("заспокойться", 13.5))
    assert unsung_tails(LINES, marks) == {0: (2, 2)}


def test_a_tail_whisper_hears_is_sung() -> None:
    marks = heard(("зацвіла", 10.5), ("шовковиця", 11.0), ("на", 11.5), ("околицях", 12.0), ("не", 13.0))
    assert unsung_tails(LINES, marks) == {}


def test_a_line_whisper_does_not_hear_at_all_is_left_alone() -> None:
    assert unsung_tails(LINES, heard(("не", 13.0))) == {}


def test_the_unsung_words_are_cut_and_the_word_before_holds_to_where_it_is_heard() -> None:
    marks = heard(("ой,", 10.0), ("зацвіла", 10.5), ("шовковиця,", 11.0), ("не", 12.9))
    out = cut_unsung(LINES, marks)
    assert out[0]["text"] == "Ой, зацвіла шовковиця"
    assert [w["text"] for w in out[0]["words"]] == ["Ой,", "зацвіла", "шовковиця"]
    assert out[0]["words"][-1]["end"] == 11.4
    assert out[1] is LINES[1]


def test_nothing_to_cut_gives_the_lines_back() -> None:
    assert cut_unsung(LINES, heard(("не", 13.0))) is LINES


def test_a_tail_that_begins_like_the_next_line_is_not_called_unsung() -> None:
    lines = [line("Я на даху, на даху я!", 10.0), line("Я на даху, чекаю тебе", 13.0)]
    # NZK «На даху я»: the «я» Whisper hears may end this line or begin the next
    marks = heard(("я", 10.0), ("на", 10.5), ("даху,", 11.0), ("на", 11.5), ("даху", 12.0), ("я", 12.8), ("на", 13.5))
    assert unsung_tails(lines, marks) == {}


def test_a_tail_whisper_hears_joined_to_the_word_before_is_sung() -> None:
    # Онліфанс: «камера, мотор» heard as one word «Камера-мотор»
    lines = [line("Ставиш мене на повтор камера, мотор", 10.0), line("Потім кажеш", 13.0)]
    marks = heard(("ставиш", 10.0), ("мене", 10.5), ("на", 11.0), ("повтор", 11.5), ("Камера-мотор,", 12.0))
    assert unsung_tails(lines, [*marks, *heard(("потім", 13.0))]) == {}


def test_a_short_tail_whisper_may_miss_is_left_alone() -> None:
    # ІКОНА: «близько, а» heard as «близького»
    lines = [line("Підійшов до неї близько, а", 10.0), line("Між нами", 13.0)]
    marks = heard(("підійшов", 10.0), ("до", 10.5), ("неї", 11.0), ("близько", 11.5), ("між", 12.9))
    assert unsung_tails(lines, marks) == {}
