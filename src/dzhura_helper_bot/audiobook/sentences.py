"""Cutting chapter text into pieces a TTS model can take."""

import re

MAX_SENTENCE_CHARS = 300
ABBREVIATIONS = frozenset("п м с вул ім проф акад св стор табл кап лейт тел пор".split())
# Real words too («рис», «ген»): an abbreviation only when the next piece goes on in lowercase or digits.
WORD_ABBREVIATIONS = frozenset("рис ген".split())
_ENDS_WITH_ABBREVIATION = re.compile(r"(?<!\w)[A-ZА-ЯІЇЄҐ]\.$|(?<!\w)(?i:" + "|".join(sorted(ABBREVIATIONS)) + r")\.$")
_ENDS_WITH_WORD_ABBREVIATION = re.compile(r"(?<!\w)(?i:" + "|".join(sorted(WORD_ABBREVIATIONS)) + r")\.$")


def split_sentences(text: str) -> list[str]:
    """Sentences; a sentence longer than MAX_SENTENCE_CHARS is cut after commas (or spaces)."""
    pieces = []
    raw: list[str] = []
    for part in re.split(r"(?<=[.!?…;])\s+", re.sub(r"\s+", " ", text).strip()):
        if raw and (
            _ENDS_WITH_ABBREVIATION.search(raw[-1])
            or (_ENDS_WITH_WORD_ABBREVIATION.search(raw[-1]) and not part[:1].isupper())
        ):
            raw[-1] += " " + part
        else:
            raw.append(part)
    for sentence in raw:
        while len(sentence) > MAX_SENTENCE_CHARS:
            cut = sentence.rfind(", ", 0, MAX_SENTENCE_CHARS)
            if cut <= 0:
                cut = sentence.rfind(" ", 0, MAX_SENTENCE_CHARS)
            if cut <= 0:
                break
            pieces.append(sentence[: cut + 1])
            sentence = sentence[cut + 2 :]
        if re.search(r"\w", sentence):
            pieces.append(sentence)
    return pieces


def pack(pieces: list[str], max_chars: int) -> list[str]:
    """Joins consecutive pieces with spaces into chunks of at most max_chars."""
    chunks: list[str] = []
    for piece in pieces:
        if chunks and len(chunks[-1]) + 1 + len(piece) <= max_chars:
            chunks[-1] += " " + piece
        else:
            chunks.append(piece)
    return chunks
