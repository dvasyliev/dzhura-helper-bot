"""Display checks on the subtitle file itself, no sound needed: the fill, the time a line is on screen, the slots.

The limits come from karaoke guides (Karaoke Mugen), not from our songs, so these are notes only: `ass_notes` is
printed by the verify command and decides nothing (not part of `verify.verify`, no fix reads it).
"""

import re

from dzhura_helper_bot.karaoke.ass_read import events
from dzhura_helper_bot.karaoke.verify import Problem

ORDER_SLACK = 0.05  # the fill may end this far past the hide
PAUSE_FILLED = 0.3  # a filled gap between two words longer than this: the fill moves while no one sings
MIN_SHOW = 1.2  # a line on screen shorter than this is hard to read
FLASH = 1.0  # a word longer than this that jumps (\k) instead of filling (\kf)

_TAGS = re.compile(r"\{\\(kf|k)(-?\d+)\}([^{]*)")
_SLOT = re.compile(r"\\pos\(([^,)]+),([^)]+)\)")


def _fills(text: str) -> list[tuple[str, float, str]]:
    return [(tag, int(centis) / 100, word) for tag, centis, word in _TAGS.findall(text)]


def _line_notes(show: float, hide: float, parts: list[tuple[str, float, str]]) -> list[Problem]:
    problems = []
    t = show
    for tag, secs, word in parts:
        if secs < 0:
            problems.append(Problem("fill-order", t, f"a negative fill time {secs:+.2f} s before «{word.strip()}»"))
        elif tag == "kf" and not word.strip() and secs > PAUSE_FILLED:
            problems.append(Problem("fill-gap", t, f"a pause of {secs:.1f} s between words is filled, not waited"))
        elif tag == "k" and word.strip() and secs > FLASH:
            problems.append(Problem("flash", t, f"«{word.strip()}» jumps after {secs:.1f} s, not filled"))
        t += secs
    if t > hide + ORDER_SLACK:
        problems.append(Problem("fill-order", t, f"the fill runs {t - hide:.1f} s past the line's hide"))
    return problems


def ass_notes(ass: str) -> list[Problem]:
    """Every display note on the lyric lines of `ass`, by time. Reported only, never a reason to fix or fail."""
    problems = []
    filled_until: dict[str, float] = {}  # slot -> when the line there has filled
    for show, hide, style, text in sorted((e for e in events(ass) if e[2] == "Lyric"), key=lambda e: e[0]):
        parts = _fills(text)
        problems += _line_notes(show, hide, parts)
        if hide - show < MIN_SHOW:
            problems.append(Problem("short-show", show, f"a line is on screen only {hide - show:.1f} s"))
        slot = _SLOT.search(text)
        if slot:
            key = slot.group(2)
            if show < filled_until.get(key, 0.0) - ORDER_SLACK:
                problems.append(
                    Problem(
                        "slot-overlap", show, f"shown {filled_until[key] - show:.1f} s before the line there has filled"
                    )
                )
            filled_until[key] = show + sum(secs for _, secs, _ in parts)
    return sorted(problems, key=lambda p: p.at)
