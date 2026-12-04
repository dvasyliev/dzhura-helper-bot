"""Singing with no lyrics line (ad-libs, wordless vocals): a line made of the words Whisper heard there."""

from difflib import SequenceMatcher

from dzhura_helper_bot.karaoke.agree import plain
from dzhura_helper_bot.karaoke.align import spread

ADLIB_GAP = 1.0  # a longer silence between two heard words starts another line
ADLIB_WORDS = 8  # most words in one line
ADLIB_MIN_PROB = 0.3  # Whisper's words it was less sure of than this are hallucinations, not singing
ADLIB_LEAD = 1.0  # a heard word this far before a span with no line, over no lyric word, is sung in it
LYRIC_MATCH = 0.75  # heard words this like a lyric line (difflib ratio, plain text) sing that line again


def _lines_of(words: list[dict], singer: int) -> list[dict]:
    lines: list[list[dict]] = []
    for word in words:
        if lines and word["start"] - lines[-1][-1]["end"] <= ADLIB_GAP and len(lines[-1]) < ADLIB_WORDS:
            lines[-1].append(word)
        else:
            lines.append([word])
    return [
        {
            "text": " ".join(w["text"] for w in line),
            "lrc_start": None,
            "adlib": True,
            "singer": singer,
            "words": line,
        }
        for line in lines
    ]


def _sung(lines: list[dict], word: dict) -> bool:
    """Whether a lyric word is shown over any part of the heard word."""
    return any(w["start"] < word["end"] and w["end"] > word["start"] for ln in lines for w in ln["words"])


def _heard_in(start: float, end: float, heard: list[dict], kept: list[dict], used: set[int]) -> list[dict]:
    """The sure Whisper words of the span not given to another span: those that start in it, and those begun up to
    ADLIB_LEAD before it (or still sung at its start) over no lyric word."""
    found = []
    for k, h in enumerate(heard):
        if k in used or not any(c.isalpha() for c in h["text"]) or h.get("probability", 1.0) < ADLIB_MIN_PROB:
            continue
        inside = start - 0.1 <= h["start"] < end
        before = h["start"] < start and (h["end"] > start or h["start"] >= start - ADLIB_LEAD) and not _sung(kept, h)
        if inside or before:
            used.add(k)
            found.append(
                {
                    "text": h["text"],
                    "start": h["start"],
                    "end": min(max(h["end"], h["start"] + 0.1), end),
                    "score": None,
                }
            )
    return found


def _lyric_at(words: list[dict], i: int, texts: list[str]) -> tuple[float, int, str] | None:
    """(likeness, how many words, the lyric line) for the lyric line the heard words from i on sing most alike."""
    return max(
        (
            (SequenceMatcher(None, plain(t), plain(" ".join(w["text"] for w in words[i : i + n]))).ratio(), n, t)
            for t in texts
            for n in range(1, min(ADLIB_WORDS, len(words) - i) + 1)
        ),
        default=None,
    )


def _laid(words: list[dict], texts: list[str], singer: int) -> list[dict]:
    """The heard words as lines: a run that sings a lyric line shows that line's words over its time, the rest as heard."""
    out: list[dict] = []
    rest: list[dict] = []
    i = 0
    while i < len(words):
        found, after = _lyric_at(words, i, texts), _lyric_at(words, i + 1, texts)
        # a lyric line sung from here, not one that a heard word before it only blurs
        if found is None or found[0] < LYRIC_MATCH or (after is not None and after[0] > found[0]):
            rest.append(words[i])
            i += 1
            continue
        _, n, text = found
        out += _lines_of(rest, singer)
        rest = []
        out.append(
            {
                "text": text,
                "lrc_start": None,
                "adlib": True,
                "singer": singer,
                "words": spread(text.split(), words[i]["start"], words[i + n - 1]["end"]),
            }
        )
        i += n
    return out + _lines_of(rest, singer)


def _joined(spans: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """The spans, those under ADLIB_GAP apart made one: a line sung over the pause stays whole."""
    out: list[tuple[float, float]] = []
    for start, end in spans:
        if out and start - out[-1][1] < ADLIB_GAP:
            out[-1] = (out[-1][0], max(out[-1][1], end))
        else:
            out.append((start, end))
    return out


def add_adlibs(lines: list[dict], spans: list[tuple[float, float]], heard: list[dict]) -> list[dict]:
    """The lines with, for each span of singing with no line, lines of the Whisper words (`heard`: text, start, end)
    there (_heard_in) that were not doubtful (`probability`; none counts as sure), each word ending by the span's end.
    Words that sing a lyric line again (a chorus the lyrics write fewer times) show that line. Ad-lib lines of an
    earlier run are dropped first; `lines` itself comes back when there are none before and none after."""
    kept = [ln for ln in lines if not ln.get("adlib")]
    texts = list(dict.fromkeys(ln["text"] for ln in kept))
    used: set[int] = set()
    added: list[dict] = []
    for start, end in _joined(spans):
        before = [ln for ln in kept if ln["words"][0]["start"] < start]
        singer = before[-1]["singer"] if before else 0
        added += _laid(_heard_in(start, end, heard, kept, used), texts, singer)
    if len(kept) == len(lines) and not added:
        return lines
    return sorted([*kept, *added], key=lambda ln: ln["words"][0]["start"])
