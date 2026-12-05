from pathlib import Path

import pytest

from dzhura_helper_bot.karaoke.lyrics import parse_plain
from dzhura_helper_bot.karaoke.repeats import is_label, variants

FIXTURES = Path(__file__).parent / "fixtures" / "steps"


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "row",
    [
        "[Куплет 1, АнтитілА]:",
        "[Припев, KAZKA]:",
        "Приспів:",
        "Приспів x2:",
        "(Приспів)",
        "Вст.",
        "Програш",
        "Соло:",
        "8*",
        "E|---7---7-----|",
        "B|---6---6---6",
        "Chorus 2",
        "[Verse 1]",
        "x4",
        "(2 рази)",
        "(Куплет 1)",
        "(Verse 2)",
        "(Chorus 2):",
        "(Приспів 2)",
        "Куплет 1, АнтитілА:",
        "(Приспів, KAZKA)",
        "Приспів: x2",
        "Вст. 2",
        "Пр.:",
        "Пр.",
        "Приспів 2р.",
        "Приспів (2р)",
        "Приспів [x2]",
        "N.C",
        "N.C.",
        "NC",
        "(N.C.)",
    ],
)
def test_is_label(row: str) -> None:
    assert is_label(row)


@pytest.mark.parametrize(
    "row",
    [
        "Приспів мого серця",
        "Соло моє",
        "Там де ми є...",
        "В кінці сценарію happy end.",
        "А-а-а-а",
        "О-о-о",
        "Приспів, ми співаємо",
        "Соло, моє",
        "Обійми мене (2 рази)",
        "Пройшов день",
        "Я Адам x2.",
        "Nice",
    ],
)
def test_is_not_label(row: str) -> None:
    assert not is_label(row)


def test_parse_plain_tdme_has_no_labels_or_tabs() -> None:
    texts = [ln["text"] for ln in parse_plain(fixture("007_tdme_mychords.txt"))]
    assert texts == [
        "Тихо тихо, стоп марафон.",
        "Ти прокидаєшся, це був лиш сон.",
        "Немає фейкiв, лукавих слiв.",
        "Чистий розум замiсть голiв.",
        "Хто малював на екранi фiльм.",
        "Хто давав ролi i наносив грим.",
        "Хто лише лялька, а хто Карабас.",
        "Зрозумiти саме час.",
        "Ху-у-у-у... часом віє вітер.",
        "I човен на воді гойдає.",
        "Ху-у-у-у... нiчого не бійся.",
        "В кінці сценарію happy end.",
        "Там де ми є...",
        "Там де ми є...",
        "Там де ми є...",
        "Там де ми є...",
        "Там де ми є...",
        "Там де ми є...",
        "Там де ми є...",
        "Там де ми є...",
    ]
    assert not any("|" in t or t.startswith("[") or t in {"8*", "Вст."} for t in texts)


def test_parse_plain_keeps_sung_vowel_rows() -> None:
    assert [ln["text"] for ln in parse_plain("О-о-о\nА-а-а-а\n8*\nx4\n")] == ["О-о-о", "А-а-а-а"]


def lines(text: str) -> list[str]:
    return [ln["text"] for ln in parse_plain(text)]


def test_line_marker_repeats_the_line() -> None:
    assert "Я Адам\nЯ Адам" in variants("Я Адам x2")[1]


def test_bare_marker_repeats_paragraph_or_line() -> None:
    text = "А\nБ\n\nx2\n\nВ"
    out = variants(text)
    assert out[0] == text
    assert any(v.split() == ["А", "Б", "А", "Б", "В"] for v in out)
    assert any(v.split() == ["А", "Б", "Б", "В"] for v in out)


def test_bare_chorus_label_takes_the_first_chorus() -> None:
    text = "Приспів:\nТам де ми є\n\nКуплет 2:\nЛюби вільно\n\nПриспів:\n\nКінець"
    assert lines(variants(text)[1]) == ["Там де ми є", "Люби вільно", "Там де ми є", "Кінець"]


def test_labelled_marker_repeats_the_block_after_it() -> None:
    assert lines(variants("Приспів x2:\nРаз\nДва\n\nТри")[1]) == ["Раз", "Два", "Раз", "Два", "Три"]


def test_marker_mid_line_is_text() -> None:
    assert variants("Два рази на день я тут") == ["Два рази на день я тут"]


def test_no_markers_gives_one_variant() -> None:
    text = fixture("006_obiimy_mychords.txt").replace("x4", "")
    assert variants(text) == [text]


@pytest.mark.parametrize(
    ("row", "times"),
    [("Я Адам x4", 4), ("Я Адам 2x", 2), ("Я Адам (3 рази)", 3), ("Я Адам (двічі)", 2), ("Я Адам (twice)", 2)],
)
def test_marker_means_sung_that_many_times_in_all(row: str, times: int) -> None:
    assert lines(variants(row)[1]) == ["Я Адам"] * times


def test_variants_are_at_most_three_and_distinct() -> None:
    out = variants(fixture("006_obiimy_mychords.txt"))
    assert len(out) == 3
    assert len(set(out)) == 3
    assert out[0] == fixture("006_obiimy_mychords.txt")


def test_bare_marker_by_block_and_by_line_in_the_song() -> None:
    block, line = (lines(v) for v in variants(fixture("006_obiimy_mychords.txt"))[1:])
    assert len(block) - len(line) == 3 * 3  # x4 repeats a 4-line paragraph or one line
    assert line.count("Твоя весна прийде нехай.") == 3 + 3  # three in the text, the x4 line three more times


def test_marker_text_never_survives_in_variants() -> None:
    out = variants("Приспів x2:\nРаз x2\nДва\n\nx3\n\nТри (2 рази)")
    block, line = (lines(v) for v in out[1:])
    chorus = ["Раз", "Раз", "Два"] * 2
    assert block == chorus * 3 + ["Три", "Три"]
    assert line == chorus + ["Два", "Два"] + ["Три", "Три"]


@pytest.mark.parametrize(
    ("text", "sung"),
    [
        ("Куплет:\nА x2\nБ\n\nВ", ["А", "А", "Б", "В"]),
        ("[Приспів]\nА\nБ\n[Куплет 2]\nВ x2", ["А", "Б", "В", "В"]),
        ("Приспів x2:\nРаз x2\nДва", ["Раз", "Раз", "Два", "Раз", "Раз", "Два"]),
        (
            "Приспів:\nРаз x3\nДва\n\nКуплет:\nВ\n\nПриспів:\n\nК",
            ["Раз", "Раз", "Раз", "Два", "В"] + ["Раз", "Раз", "Раз", "Два", "К"],
        ),
    ],
)
def test_end_marker_inside_a_labelled_block_is_written_out(text: str, sung: list[str]) -> None:
    assert lines(variants(text)[1]) == sung
    assert lines(variants(text)[-1]) == sung


@pytest.mark.parametrize(
    ("row", "shown"),
    [
        ("Я Адам x2", "Я Адам"),
        ("Обійми мене (2 рази)", "Обійми мене"),
        ("Два рази на день я тут", "Два рази на день я тут"),
        ("Я Адам x2.", "Я Адам"),
        ("Я Адам (x2).", "Я Адам"),
        ("Я Адам(x2)", "Я Адам"),
        ("Я Адам [x2]", "Я Адам"),
        ("Я Адам 2 р.", "Я Адам"),
        ("Я Адам - x2", "Я Адам"),
        ("Я Адам — (2 рази)", "Я Адам"),
        ("x2 я Адам, 2 рази на день x2 ще", "x2 я Адам, 2 рази на день x2 ще"),
    ],
)
def test_parse_plain_strips_a_trailing_marker(row: str, shown: str) -> None:
    assert lines(row) == [shown]


def test_parse_plain_keeps_a_sung_word_like_a_marker() -> None:
    assert lines("Я бачив тебе двічі") == ["Я бачив тебе двічі"]


@pytest.mark.parametrize("row", ["Приспів 2р.", "Приспів (2р)", "Пр.:"])
def test_parse_plain_drops_a_label_with_a_marker(row: str) -> None:
    assert lines(f"{row}\nРаз") == ["Раз"]


def test_label_with_a_times_marker_repeats_its_block() -> None:
    assert lines(variants("Приспів 2р.:\nРаз\nДва")[1]) == ["Раз", "Два", "Раз", "Два"]


@pytest.mark.parametrize("row", ["Я Адам x2.", "Я Адам - x2", "Я Адам(x2)", "Я Адам 2 р."])
def test_variants_write_out_every_marker_form(row: str) -> None:
    assert lines(variants(row)[1]) == ["Я Адам", "Я Адам"]


def test_parse_plain_drops_the_bold_and_italic_marks_of_a_genius_text() -> None:
    text = "[Приспів: A, <b>A & B</b>]\n<b>Ой, що це коїться?</b>\n<i>Ой, ой, ой!</i>"
    assert [ln["text"] for ln in parse_plain(text)] == ["Ой, що це коїться?", "Ой, ой, ой!"]
