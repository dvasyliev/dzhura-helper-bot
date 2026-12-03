from pathlib import Path

import pytest

from dzhura_helper_bot.karaoke.lyrics import parse_plain
from dzhura_helper_bot.karaoke.repeats import is_label

FIXTURES = Path(__file__).parent / "fixtures"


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
    ],
)
def test_is_not_label(row: str) -> None:
    assert not is_label(row)


def test_parse_plain_tdme_has_no_labels_or_tabs() -> None:
    texts = [ln["text"] for ln in parse_plain(fixture("mychords_tdme.txt"))]
    assert texts[0] == "Тихо тихо, стоп марафон."
    assert not any("|" in t or t.startswith("[") or t in {"8*", "Вст."} for t in texts)


def test_parse_plain_keeps_sung_vowel_rows() -> None:
    assert [ln["text"] for ln in parse_plain("О-о-о\nА-а-а-а\n8*\nx4\n")] == ["О-о-о", "А-а-а-а"]
