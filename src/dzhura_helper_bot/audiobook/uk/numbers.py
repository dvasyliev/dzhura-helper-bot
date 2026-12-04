"""Spells out numbers in Ukrainian text, with the case the common book patterns need."""

import re

from num2words import num2words

MONTHS = "січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня"
# Heading word → gender of the ordinal that follows it («Розділ перший», «Частина перша»).
HEADINGS = {"розділ": "m", "частина": "f", "глава": "f", "книга": "f", "том": "m", "дія": "f", "сцена": "f"}
ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}
# Latin plus the Cyrillic lookalikes І, Х, С that Ukrainian texts often use.
ROMAN_LETTERS = "IVXLCІХС"
# A heading also takes a lowercase Latin numeral («Розділ iii»).
HEADING_LETTERS = ROMAN_LETTERS + "ivx"
STRESS = "\u0301"
CYRILLIC_TO_LATIN = str.maketrans("ІХС", "IXC")


def cardinal(n: int) -> str:
    return re.sub(r"^одна тисяча", "тисяча", num2words(n, lang="uk"))


def ordinal(n: int, form: str = "m") -> str:
    """form: m (nominative masculine), f (nominative feminine), gen (genitive), loc (locative)."""
    words = re.sub(r"^одна тисяча", "тисяча", num2words(n, lang="uk", to="ordinal"))
    soft = words.endswith("ій")  # третій
    stem = words[:-2]
    endings = {
        "m": "ій" if soft else "ий",
        "f": "я" if soft else "а",
        "gen": "ього" if soft else "ого",
        "loc": "ьому" if soft else "ому",
    }
    return stem + endings[form]


def is_roman(s: str) -> bool:
    return bool(s) and all(c in HEADING_LETTERS for c in s)


def roman(s: str) -> int:
    values = [ROMAN[c] for c in s.replace(STRESS, "").translate(CYRILLIC_TO_LATIN).upper()]
    return sum(-v if i + 1 < len(values) and v < values[i + 1] else v for i, v in enumerate(values))


def numbers_to_words(text: str) -> str:
    heading = "|".join(HEADINGS)
    text = re.sub(
        # A lone С before a capitalised word is an initial («Том С. Сойєр»), not a hundred.
        rf"\b((?i:{heading}))\s+(?![СC]\b\.?\s+[A-ZА-ЯІЇЄҐ])([{HEADING_LETTERS}{STRESS}]+|\d+)\b",
        lambda m: (
            f"{m[1]} {ordinal(roman(m[2]) if is_roman(m[2].replace(STRESS, '')) else int(m[2]), HEADINGS[m[1].lower()])}"
        ),
        text,
    )
    # A line that is only a numeral («ХІІ», «ІІ.») is a chapter number.
    text = re.sub(
        rf"^([{ROMAN_LETTERS}{STRESS}]+)(\.?)$",
        lambda m: ordinal(roman(m[1]), "m").capitalize() + m[2],
        text,
        flags=re.MULTILINE,
    )
    text = re.sub(rf"\b(\d+)(?=\s+(?:{MONTHS})\b)", lambda m: ordinal(int(m[1]), "gen"), text)
    text = re.sub(r"\b(\d+)(?=\s+року\b)", lambda m: ordinal(int(m[1]), "gen"), text)
    text = re.sub(r"\b(\d+)(?=\s+році\b)", lambda m: ordinal(int(m[1]), "loc"), text)
    text = re.sub(r"\b(\d+)(?=\s+рік\b)", lambda m: ordinal(int(m[1]), "m"), text)
    return re.sub(r"\b\d+\b", lambda m: cardinal(int(m[0])), text)
