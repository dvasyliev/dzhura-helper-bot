import pytest

from dzhura_helper_bot.audiobook.uk.numbers import numbers_to_words

cases = {
    "26 липня 1864 року": "двадцять шостого липня тисяча вісімсот шістдесят четвертого року",
    "У 1812 році було 300 солдатів.": "У тисяча вісімсот дванадцятому році було триста солдатів.",
    "1991 рік": "тисяча дев'ятсот дев'яносто перший рік",
    "3 березня": "третього березня",
    "пройшла 15 миль": "пройшла п'ятнадцять миль",
    "Розділ I. Риба": "Розділ перший. Риба",
    "Частина III": "Частина третя",
    "Глава XII": "Глава дванадцята",
    "Розділ 2": "Розділ другий",
    "Я і ти": "Я і ти",
    "Розділ ХІІ": "Розділ дванадцятий",
    "Частина ХХII": "Частина двадцять друга",
    "Глава ХІ\u0301І": "Глава дванадцята",
    "Книга і сім": "Книга і сім",
    "Книга ІІ": "Книга друга",
    "Розділ iii": "Розділ третій",
    "Том С. Сойєр": "Том С. Сойєр",
    "Розділ С. Риба": "Розділ С. Риба",
}


@pytest.mark.parametrize(("given", "expected"), cases.items())
def test_numbers_to_words(given: str, expected: str) -> None:
    assert numbers_to_words(given) == expected


def test_lone_numeral_line() -> None:
    lines = numbers_to_words("І\nТекст\nХІ\u0301І\nЇ ось").split("\n")
    assert lines == ["Перший", "Текст", "Дванадцятий", "Ї ось"]
    assert numbers_to_words("С. Верн") == "С. Верн"


def test_lone_numeral_lines_with_a_dot_and_latin() -> None:
    assert numbers_to_words("ІІ.\nТекст\nIV\nX.").split("\n") == ["Другий.", "Текст", "Четвертий", "Десятий."]
