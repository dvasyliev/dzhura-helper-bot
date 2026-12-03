"""Repeat markers and section labels in plain lyrics («x2», «(2 рази)», «Приспів:», tab rows): what is never sung."""

import re

# «x2», «х2» (Cyrillic х), «×3», «(2 рази)», «(двічі)», «2 рази»: how many times the line or block is sung.
MARK = re.compile(r"\(?\s*(?:[xх×]\s*\d+|\d+\s*рази?|двічі|тричі)\s*\)?", re.I)

_LABEL_WORDS = (
    "приспів|припев|куплет|бридж|програш|проигрыш|вступ|вст|кода|соло|аутро|інтро"
    "|chorus|verse|bridge|pre-chorus|intro|outro|hook|refrain"
)
_HEAD = rf"[\[(]?(?:{_LABEL_WORDS})(?:\s*\d+)?"
_TAIL = rf"(?:\s*(?:{MARK.pattern}|\d+))?"  # a marker or a number after the colon: «Приспів: x2», «Вст. 2»
# «Приспів:», «(Куплет 1)», «Chorus 2», «Приспів x2:»
_PLAIN_LABEL = re.compile(rf"{_HEAD}(?:\s*{MARK.pattern})?[\])]?\s*[:.]?{_TAIL}", re.I)
# «, name» only when the row is closed by a bracket or a colon, so a sung «Приспів, ми співаємо» is not a label
_NAMED_LABEL = re.compile(rf"{_HEAD},\s*[^,:.\])]+(?:\s*{MARK.pattern})?(?:[\])]\s*[:.]?|\s*:){_TAIL}", re.I)
_BRACKETED = re.compile(r"\[.*\]:?")
_TAB_ROW = re.compile(r"[A-Ga-g][#b]?\|")
_LETTER = re.compile(r"[^\W\d_]")


def is_label(row: str) -> bool:
    """A row that is never sung: a section label in any form, a tab or chord row, a bare repeat marker, or a row with
    no letter at all."""
    text = row.strip()
    return bool(
        not _LETTER.search(text)
        or _TAB_ROW.match(text)
        or _BRACKETED.fullmatch(text)
        or _PLAIN_LABEL.fullmatch(text)
        or _NAMED_LABEL.fullmatch(text)
        or MARK.fullmatch(text)
    )
