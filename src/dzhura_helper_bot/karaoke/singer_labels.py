"""Who sings each line, as a lyrics site says it: Genius marks every part «[Приспів: A & B]» with its singers."""

import difflib
import re
import unicodedata
import json
from collections import Counter
from pathlib import Path
from collections.abc import Sequence
from typing import NamedTuple

from dzhura_helper_bot.karaoke.lyrics import STYLE_MARK
from dzhura_helper_bot.karaoke.singers import MAX_SINGERS, TOGETHER
from dzhura_helper_bot.karaoke.verify import Problem
from dzhura_helper_bot.shared.genius import normalise

_HEADER = re.compile(r"^\[([^\]]*)\]$")
_MARKED = re.compile(r"<([bi])>(.*?)</\1>", re.I)
_NAMES = re.compile(r"\s*(?:,|&|\sx\s|\bfeat\.|\bfeaturing\b)\s*", re.I)
_WORD = re.compile(r"[^\W\d_]+")


class Section(NamedTuple):
    names: list[str]  # the singers the header names; none when it names nobody
    lines: list[str]


def _split(names: str) -> list[str]:
    """«A & B» → ["A", "B"]."""
    clean = "".join(c for c in names if unicodedata.category(c) != "Cf")  # the site hides marks inside names
    return [n for n in (p.strip() for p in _NAMES.split(clean)) if n]


def _names(header: str) -> dict[str, list[str]]:
    """«Приспів: A, <b>A & B</b>, <i>B</i>» → {"": ["A"], "b": ["A", "B"], "i": ["B"]}: the singers of the plain lines
    under it and of the lines Genius sets in bold or italics. A header with no colon names nobody."""
    _, colon, rest = header.partition(":")
    if not colon:
        return {"": []}
    marked = {m.group(1).lower(): _split(m.group(2)) for m in _MARKED.finditer(rest)}
    return {"": _split(_MARKED.sub("", rest)), **marked}


def parse_sections(text: str) -> list[Section]:
    """The parts of a Genius text: each header opens a part with the singers it names, the lines under it follow. A
    bold or italic line opens a part of its own with the singers the header gives that mark (ШОВКОВИЦЯ: bold lines
    sung by both, italic ones by one), or the header's own when it gives none."""
    sections: list[Section] = []
    names: dict[str, list[str]] = {"": []}
    opened = True
    for raw in text.splitlines():
        line = raw.strip()
        header = _HEADER.match(line)
        if header:
            names, opened = _names(header.group(1)), True
        elif line:
            mark = _MARKED.fullmatch(line)
            singers = names.get(mark.group(1).lower(), names[""]) if mark else names[""]
            if opened or sections[-1].names != singers:
                sections.append(Section(singers, []))
                opened = False
            sections[-1].lines.append(STYLE_MARK.sub("", line).strip())
    return sections


def _words(text: str) -> list[str]:
    return _WORD.findall(text.lower())


def line_sections(lines: list[dict], sections: list[Section]) -> list[int | None]:
    """The part of the site's text each of our lines is in, by the words they share in order; None when it shares none."""
    theirs = [(w, i) for i, s in enumerate(sections) for text in s.lines for w in _words(text)]
    ours = [(w, i) for i, ln in enumerate(lines) for w in _words(ln["text"])]
    matcher = difflib.SequenceMatcher(None, [w for w, _ in theirs], [w for w, _ in ours], autojunk=False)
    votes: list[Counter[int]] = [Counter() for _ in lines]
    for a, b, size in matcher.get_matching_blocks():
        for k in range(size):
            votes[ours[b + k][1]][theirs[a + k][1]] += 1
    return [v.most_common(1)[0][0] if v else None for v in votes]


def label_singers(found: list[int | None], sections: list[Section]) -> list[int | None]:
    """The singer of each line from its part: two or more names are TOGETHER, one name its number in order of first
    appearance; None for a line in no part or a part that names nobody."""
    order: dict[str, int] = {}
    result: list[int | None] = []
    for section in found:
        names = sections[section].names if section is not None else []
        if len(names) >= 2:
            result.append(TOGETHER)
        elif names:
            key = normalise(names[0])
            result.append(order.setdefault(key, min(len(order), MAX_SINGERS - 1)))
        else:
            result.append(None)
    return result


UNSURE = 0.1  # a voice margin below this says the voice cannot tell the line's singer
MIN_SURE = 2  # lines of a part that must agree before an unsure line of it takes their colour


class Singers(NamedTuple):
    final: list[int]  # the singer each line gets
    labels: list[int | None]  # what the site says (None where it says nothing)
    voice: list[int]  # what the voice says, its numbers turned into the site's where they match


def _unsure(margin: float | None) -> bool:
    return margin is not None and margin < UNSURE


def _part_colour(part: list[int], sure: list[bool]) -> int | None:
    """The colour most of a part's sure lines have, when enough of them agree."""
    votes = Counter(v for v, ok in zip(part, sure, strict=True) if ok)
    top = votes.most_common(2)
    if sum(votes.values()) < MIN_SURE or (len(top) > 1 and top[0][1] == top[1][1]):
        return None
    return top[0][0]


def by_labels(lines: list[dict], sections: list[Section], voice: list[int], sure: Sequence[float | None]) -> Singers:
    """The site's labels first, then the voice for the lines the site names nobody for. The voice's numbers are turned
    into the site's by the lines both name; a line the voice is unsure of takes the colour of the part it is in."""
    found = line_sections(lines, sections)
    labels = label_singers(found, sections)
    pairs = Counter(
        (v, lab) for v, lab in zip(voice, labels, strict=True) if lab is not None and TOGETHER not in (v, lab)
    )
    renumber: dict[int, int] = {}
    for (v, lab), _ in pairs.most_common():
        if v not in renumber and lab not in renumber.values():
            renumber[v] = lab
    heard = [v if v == TOGETHER else renumber.get(v, v) for v in voice]
    final = [lab if lab is not None else v for lab, v in zip(labels, heard, strict=True)]
    for part in {f for f in found if f is not None}:
        at = [i for i, f in enumerate(found) if f == part]
        colour = _part_colour([final[i] for i in at], [labels[i] is not None or not _unsure(sure[i]) for i in at])
        if colour is None:
            continue
        for i in at:
            if labels[i] is None and _unsure(sure[i]):
                final[i] = colour
    return Singers(final, labels, heard)


def singer_notes(lines: list[dict], labels: list[int | None], voice: list[int], pause: float) -> list[Problem]:
    """A note for each line the site names a singer of and the voice says another (in video time): a report only."""
    return [
        Problem(
            "singer",
            ln["words"][0]["start"] + pause,
            f"«{ln['text']}»: the site says singer {_name(lab)}, the voice says {_name(v)}",
        )
        for ln, lab, v in zip(lines, labels, voice, strict=True)
        if lab is not None and lab != v and ln["words"]
    ]


def _name(singer: int) -> str:
    return "both" if singer == TOGETHER else str(singer + 1)


def work_notes(work: str) -> list[Problem]:
    """singer_notes on a song folder; none when its singers.json holds no site labels."""
    saved = json.loads(Path(work, "singers.json").read_text(encoding="utf-8"))
    if "labels" not in saved:
        return []
    shown = json.loads(Path(work, "aligned.json").read_text(encoding="utf-8"))
    shown = [ln for ln in shown if not ln.get("adlib")]
    pause = json.loads(Path(work, "countin.json").read_text(encoding="utf-8"))["pause"]
    return singer_notes(shown, saved["labels"], saved["voice"], pause)
