"""Repeat markers and section labels in plain lyrics («x2», «(2 рази)», «Приспів:», tab rows): what is never sung."""

import re
from collections.abc import Sequence

_TIMES = r"(?:[xх×]\s*\d+|\d+\s*[xх×])"  # «x2», «х2» (Cyrillic х), «×3», «2x»
_SHORT = r"\d+\s*р\b\.?"  # «2р.», «2 р»
_WORDS = rf"(?:\d+\s*рази?|{_SHORT}|двічі|тричі|twice)"  # «2 рази», «2р.», «двічі»
# «x2», «2x», «(2 рази)», «[2р]», «(двічі)», «twice»: how many times the line or block is sung, in all.
MARK = re.compile(rf"[(\[]?\s*(?:{_TIMES}|{_WORDS})\s*[)\]]?", re.I)
# At the end of a sung row, with its separator («Я Адам - x2.») and any punctuation after it: a bracketed form or the
# unambiguous bare ones («x2», «2 р.»), not «Я бачив тебе двічі».
_END_MARK = re.compile(
    rf"(?:\s*(?:[-–—]\s*)?[(\[]\s*(?:{_TIMES}|{_WORDS})\s*[)\]]|(?:\s+[-–—])?\s+(?:{_TIMES}|{_SHORT}))[\s.,;:!]*$",
    re.I,
)
# The same without the separator: a row that ends with a marker token, whether or not it is bracketed.
_MARKED_END = re.compile(rf"(?:[(\[]\s*(?:{_TIMES}|{_WORDS})\s*[)\]]|(?<!\w)(?:{_TIMES}|{_SHORT}))[\s.,;:!]*$", re.I)
_CHORUS_LABEL = re.compile(r"[\[(]?(?:приспів|припев|chorus)", re.I)

_LABEL_WORDS = (
    "приспів|припев|куплет|бридж|програш|проигрыш|вступ|вст|пр|кода|соло|аутро|інтро"
    "|chorus|verse|bridge|pre-chorus|intro|outro|hook|refrain"
)
_HEAD = rf"[\[(]?(?:{_LABEL_WORDS})(?:\s*\d+)?"
_TAIL = rf"(?:\s*(?:{MARK.pattern}|\d+))?"  # a marker or a number after the colon: «Приспів: x2», «Вст. 2»
# «Приспів:», «(Куплет 1)», «Chorus 2», «Приспів x2:»
_PLAIN_LABEL = re.compile(rf"{_HEAD}(?:\s*{MARK.pattern})?[\])]?\s*\.?:?{_TAIL}", re.I)
# «, name» only when the row is closed by a bracket or a colon, so a sung «Приспів, ми співаємо» is not a label
_NAMED_LABEL = re.compile(rf"{_HEAD},\s*[^,:.\])]+(?:\s*{MARK.pattern})?(?:[\])]\s*[:.]?|\s*:){_TAIL}", re.I)
_BRACKETED = re.compile(r"\[.*\]:?")
_TAB_ROW = re.compile(r"[A-Ga-g][#b]?\|")
_NO_CHORD = re.compile(r"[(\[]?\s*N\.?\s*C\.?\s*[)\]]?")  # «N.C.»: the chord sheets' «no chord», never sung
_LETTER = re.compile(r"[^\W\d_]")


def is_label(row: str) -> bool:
    """A row that is never sung: a section label in any form, a tab or chord row, «N.C.», a bare repeat marker, or a
    row with no letter at all."""
    text = row.strip()
    return bool(
        not _LETTER.search(text)
        or _TAB_ROW.match(text)
        or _NO_CHORD.fullmatch(text)
        or _BRACKETED.fullmatch(text)
        or _PLAIN_LABEL.fullmatch(text)
        or _NAMED_LABEL.fullmatch(text)
        or MARK.fullmatch(text)
    )


def ends_with_marker(row: str) -> bool:
    """Whether the row ends with a repeat marker, bracketed or not («Я Адам x2.», «Я Адам [x2]», «Я Адам 2 р.»)."""
    return bool(_MARKED_END.search(row.strip()))


def _times(row: str) -> int:
    """How many times in all the marker in the row says it is sung (1 without a marker)."""
    mark = MARK.search(row)
    if not mark:
        return 1
    digits = re.search(r"\d+", mark.group())
    if digits:
        return max(1, int(digits.group()))
    return 3 if "тричі" in mark.group().lower() else 2


def _split_end_mark(row: str) -> tuple[str, int]:
    """A sung row without the marker at its end, and how many times it is sung («Я Адам x2» -> «Я Адам», 2)."""
    mark = _END_MARK.search(row)
    return (row[: mark.start()], _times(mark.group())) if mark else (row, 1)


def strip_end_mark(row: str) -> str:
    """The row without a repeat marker at its end («Я Адам x2» -> «Я Адам»); a marker mid-line is text."""
    return _split_end_mark(row.strip())[0]


def _sung(rows: Sequence[str]) -> list[str]:
    return [row for row in rows if not is_label(row)]


def _paragraphs(text: str) -> list[list[str]]:
    paragraphs: list[list[str]] = [[]]
    for row in text.splitlines():
        if row.strip():
            paragraphs[-1].append(row.strip())
        elif paragraphs[-1]:
            paragraphs.append([])
    return [paragraph for paragraph in paragraphs if paragraph]


def _is_chorus_label(row: str) -> bool:
    return bool(_CHORUS_LABEL.match(row) and is_label(row))


def _rows_after(paragraph: list[str], start: int) -> list[str]:
    """The rows after a label, up to the next label or the end of the paragraph."""
    rows: list[str] = []
    for row in paragraph[start:]:
        if is_label(row):
            break
        rows.append(row)
    return rows


def _written(rows: list[str]) -> list[str]:
    """Sung rows with their end markers written out: «Я Адам x2» -> «Я Адам», «Я Адам»."""
    out: list[str] = []
    for row in rows:
        text, times = _split_end_mark(row)
        out.extend([text] * times)
    return out


def _chorus(paragraphs: list[list[str]]) -> list[str]:
    """The lines under the first chorus label that has any."""
    for paragraph in paragraphs:
        for i, row in enumerate(paragraph):
            if _is_chorus_label(row) and (rows := _rows_after(paragraph, i + 1)):
                return _written(rows)
    return []


def _expand_paragraph(paragraph: list[str], chorus: list[str], previous: list[str], *, by_line: bool) -> list[str]:
    out: list[str] = []
    i = 0
    while i < len(paragraph):
        row = paragraph[i]
        i += 1
        if MARK.fullmatch(row):  # a bare marker repeats what is above it
            base = _sung(out) or _sung(previous)
            out.extend((base[-1:] if by_line else base) * (_times(row) - 1))
        elif is_label(row):
            under = _rows_after(paragraph, i)
            block = _written(under) or (chorus if _is_chorus_label(row) else [])
            out.append(row)
            out.extend(block * _times(row))
            i += len(under)
        else:
            out.extend(_written([row]))
    return out


def _write_out(text: str, *, by_line: bool) -> str:
    paragraphs = _paragraphs(text)
    chorus = _chorus(paragraphs)
    done: list[list[str]] = []
    for paragraph in paragraphs:
        done.append(_expand_paragraph(paragraph, chorus, done[-1] if done else [], by_line=by_line))
    return "\n\n".join("\n".join(paragraph) for paragraph in done if paragraph)


def variants(text: str) -> list[str]:
    """Readings of lyrics with repeats: as written, then with every marker and bare chorus label written out (a bare
    marker repeats the paragraph above it, or only the line above it). Distinct; which one is sung is for the caller
    to judge, from the transcript."""
    readings = [text]
    for by_line in (False, True):
        reading = _write_out(text, by_line=by_line)
        if reading not in readings and reading.split() != text.split():
            readings.append(reading)
    return readings
