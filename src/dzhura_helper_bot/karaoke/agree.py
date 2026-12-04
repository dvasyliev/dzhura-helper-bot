"""Where Whisper's word times and ours agree: the other marks are read only for a song where they differ."""

import re
from difflib import SequenceMatcher
from statistics import median

from dzhura_helper_bot.karaoke.align import is_vocalise, lead, spread

WORD_TIME = 0.5  # a word's start or end may be this far from where it is sung (or, on the video, from the subtitles)
MARK_REACH = 4.0  # the same word in another mark further than this is another repeat of it
DOUBT = 0.45  # Whisper puts a word this far off: WORD_TIME less the 1/100 s rounding of the subtitles, with margin


def plain(text: str) -> str:
    return re.sub(r"[^\w]", "", text.lower())


def nearest(marks: list[dict], text: str, at: float) -> dict | None:
    near = [m for m in marks if plain(m["text"]) == plain(text) and abs(m["start"] - at) < MARK_REACH]
    return min(near, key=lambda m: abs(m["start"] - at)) if near else None


def in_doubt(lines: list[dict], heard: list[dict]) -> bool:
    """Whisper puts a shown word's start or end more than DOUBT off ours. `word-time` needs both other marks that far
    off on one side, so with no such word it reports nothing whatever the second aligner says."""
    for line in lines:
        for w in lead(line)["words"]:
            if not plain(w["text"]):
                continue
            mark = nearest(heard, w["text"], w["start"])
            if mark and (abs(w["start"] - mark["start"]) > DOUBT or abs(w["end"] - mark["end"]) > DOUBT):
                return True
    return False


MAX_MOVE = 2.0  # a word is never moved further than this


def move_agreed(lines: list[dict], second: list[dict], heard: list[dict]) -> list[dict]:
    """The lines with each shown word that both other marks put the same way off (more than WORD_TIME, agreeing with
    each other) moved to their mean, keeping its length and its gap to the shown words around it; `lines` itself when
    none moved. Bracketed backing is never moved."""
    words = [[dict(w) for w in lead(ln)["words"]] for ln in lines]
    flat = [w for row in words for w in row]
    moved = False
    for i, w in enumerate(flat):
        b, h = nearest(second, w["text"], w["start"]), nearest(heard, w["text"], w["start"])
        if not (b and h) or abs(b["start"] - h["start"]) > WORD_TIME:
            continue
        away = [m["start"] - w["start"] for m in (b, h)]
        if not (all(a > WORD_TIME for a in away) or all(a < -WORD_TIME for a in away)):
            continue
        shift = (b["start"] + h["start"]) / 2 - w["start"]
        before = flat[i - 1]["end"] if i else float("-inf")
        after = flat[i + 1]["start"] if i + 1 < len(flat) else float("inf")
        if abs(shift) > MAX_MOVE or w["start"] + shift < before or w["end"] + shift > after:
            continue
        w["start"], w["end"] = w["start"] + shift, w["end"] + shift
        moved = True
    if not moved:
        return lines
    return [{**ln, "words": [*row, *ln["words"][len(row) :]]} for ln, row in zip(lines, words, strict=True)]


def _side(w: dict, b: dict, h: dict | None) -> int | None:
    """Where both other marks, agreeing with each other, put the word: 1 later than ours (more than WORD_TIME), -1
    earlier, 0 in place; None when Whisper did not hear it or they disagree."""
    if h is None or abs(b["start"] - h["start"]) > WORD_TIME:
        return None
    away = [m["start"] - w["start"] for m in (b, h)]
    return 1 if all(a > WORD_TIME for a in away) else -1 if all(a < -WORD_TIME for a in away) else 0


def move_agreed_lines(lines: list[dict], second: list[dict], heard: list[dict]) -> list[dict]:
    """The lines laid in the wrong place as a whole (squeezed in before they are sung) given the second aligner's
    times: two or more shown words where both other marks agree on a place the same way off ours, and none where they
    agree it is right. move_agreed moves a word only within its neighbours, so a squeezed line stays. A line with
    backing is left alone; one moves only when the second aligner has each word in order and the line then does not
    cross the lines next to it. `lines` itself when none moves."""
    out = list(lines)
    for k, line in enumerate(lines):
        words = line["words"]
        found = [nearest(second, w["text"], w["start"]) for w in words]
        marks = [b for b in found if b is not None]
        if len(lead(line)["words"]) != len(words) or len(marks) != len(words):
            continue
        if any(b["start"] < a["end"] - 0.01 for a, b in zip(marks, marks[1:], strict=False)):
            continue
        sides = [_side(w, b, nearest(heard, w["text"], w["start"])) for w, b in zip(words, marks, strict=True)]
        agreed = [s for s in sides if s is not None]
        if len(agreed) < 2 or len(set(agreed)) != 1 or agreed[0] == 0:
            continue
        before = out[k - 1]["words"][-1]["end"] if k and out[k - 1]["words"] else float("-inf")
        after = lines[k + 1]["words"][0]["start"] if k + 1 < len(lines) and lines[k + 1]["words"] else float("inf")
        if marks[0]["start"] < before or marks[-1]["end"] > after:
            continue
        out[k] = {
            **line,
            "words": [{**w, "start": b["start"], "end": b["end"]} for w, b in zip(words, marks, strict=True)],
        }
    return lines if out == lines else out


SNAP_REACH = 6.0  # Whisper's word this far from ours may still be the same word sung: a whole line placed one slot off
HUM_MAX = 5.0  # a vocalise laid into a pause takes at most this much of it, ending at the next line


def same_word(a: str, b: str) -> bool:
    """The same word, allowing the ending Whisper hears another way («знайомий», «знайомі»)."""
    a, b = plain(a), plain(b)
    return a == b or (min(len(a), len(b)) >= 5 and SequenceMatcher(None, a, b).ratio() >= 0.75)


def _pairs(words: list[dict], heard: list[dict]) -> list[tuple[int, int]]:
    """The longest run of shown words matched in order to Whisper's (each pair the same word, at most SNAP_REACH
    apart): a phrase sung as often as the lyrics say lands on each of its places in turn, not on the nearest one."""
    n, m = len(words), len(heard)
    best = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            best[i][j] = max(best[i + 1][j], best[i][j + 1])
            if abs(words[i]["start"] - heard[j]["start"]) <= SNAP_REACH and same_word(
                words[i]["text"], heard[j]["text"]
            ):
                best[i][j] = max(best[i][j], best[i + 1][j + 1] + 1)
    pairs, i, j = [], 0, 0
    while i < n and j < m:
        if (
            abs(words[i]["start"] - heard[j]["start"]) <= SNAP_REACH
            and same_word(words[i]["text"], heard[j]["text"])
            and best[i][j] == best[i + 1][j + 1] + 1
        ):
            pairs.append((i, j))
            i, j = i + 1, j + 1
        elif best[i + 1][j] >= best[i][j + 1]:
            i += 1
        else:
            j += 1
    return pairs


def _shifted(line: dict, shift: float, start: float | None = None, end: float | None = None) -> dict:
    """The line moved by `shift`, or, given a span, its shown words and its backing laid over that span."""
    words = line["words"]
    if start is not None and end is not None:
        shown = len(lead(line)["words"])
        return {
            **line,
            "words": [
                *spread([w["text"] for w in words[:shown]], start, end),
                *(spread([w["text"] for w in words[shown:]], start, end) if words[shown:] else []),
            ],
        }
    return {
        **line,
        "words": [{**w, "start": round(w["start"] + shift, 3), "end": round(w["end"] + shift, 3)} for w in words],
    }


def snap_lines(lines: list[dict], heard: list[dict]) -> list[dict]:
    """The lines a whole slot off where Whisper hears them sung put there, and a vocalise next to a moved line laid
    over the pause before the next line («У-у-у-у» the model does not hear lets «Просто знайомі» take its place, and
    every line after it lands one slot late). A line moves only when two or more of its shown words are matched, all
    the same way off by more than MAX_MOVE (a nearer one is move_agreed's), and only when it does not cross a line next to it; `lines` itself when
    none moves."""
    shown = [lead(ln)["words"] for ln in lines]
    flat = [(k, w) for k, row in enumerate(shown) for w in row if plain(w["text"])]
    shifts: dict[int, list[float]] = {}
    for i, j in _pairs([w for _, w in flat], heard):
        k, w = flat[i]
        shifts.setdefault(k, []).append(heard[j]["start"] - w["start"])
    moves = {
        k: sum(s) / len(s)
        for k, s in shifts.items()
        if len(s) >= 2 and max(s) - min(s) <= WORD_TIME and min(abs(x) for x in s) > MAX_MOVE
    }
    while moves:
        out = _snapped(lines, moves)
        rows = [lead(ln)["words"] for ln in out]
        crossed = {
            side
            for k, (a, b) in enumerate(zip(rows, rows[1:], strict=False))
            if a and b and b[0]["start"] < a[-1]["end"] - 0.01
            for side in (k, k + 1)
        }
        if not crossed & moves.keys():
            return out
        moves = {k: m for k, m in moves.items() if k not in crossed}
    return lines


def _snapped(lines: list[dict], moves: dict[int, float]) -> list[dict]:
    out = [_shifted(ln, moves[k]) if k in moves else ln for k, ln in enumerate(lines)]
    for k, ln in enumerate(out):
        if (k - 1 in moves or k + 1 in moves) and k not in moves and is_vocalise(lead(ln)["words"]):
            after = lead(out[k - 1])["words"][-1]["end"] if k else 0.0
            before = lead(out[k + 1])["words"][0]["start"] if k + 1 < len(out) else after + HUM_MAX
            if before > after:
                out[k] = _shifted(ln, 0.0, max(after, before - HUM_MAX), before)
    return out


REPEAT_FIT = 3  # words of a repeat the second aligner lays with the gaps of its heard twin, at least


def _heard(line: dict, heard: list[dict]) -> bool:
    """Whisper hears at least half the line's words where we show them, so its placing is right."""
    words = [w for w in lead(line)["words"] if plain(w["text"])]
    near = [nearest(heard, w["text"], w["start"]) for w in words]
    hits = sum(1 for w, h in zip(words, near, strict=True) if h and abs(h["start"] - w["start"]) <= WORD_TIME)
    return len(words) >= REPEAT_FIT and 2 * hits >= len(words)


def _repeat_moves(lines: list[dict], second: list[dict], heard: list[dict]) -> dict[int, dict]:
    """Each line Whisper does not hear, with backing none, that repeats a line it does hear (a chorus sung again):
    the heard twin's words moved to where the second aligner lays most of the repeat with the twin's gaps, when that
    is over WORD_TIME from ours and crosses no line next to it."""
    twins = {plain(ln["text"]): ln for ln in lines if _heard(ln, heard)}
    found: dict[int, dict] = {}
    for k, line in enumerate(lines):
        twin = twins.get(plain(line["text"]))
        words = line["words"]
        if twin is None or twin is line or len(lead(line)["words"]) != len(words) or _heard(line, heard):
            continue
        shape = [w["start"] - twin["words"][0]["start"] for w in twin["words"]]
        marks = [nearest(second, w["text"], w["start"]) for w in words]
        anchors = [m["start"] - at for m, at in zip(marks, shape, strict=True) if m]
        if len(anchors) < REPEAT_FIT:
            continue
        start = median(anchors)
        if (
            sum(1 for a in anchors if abs(a - start) <= WORD_TIME) * 2 <= len(anchors)
            or abs(start - words[0]["start"]) <= WORD_TIME
        ):
            continue
        shift = start - twin["words"][0]["start"]
        laid = [{**w, "start": round(w["start"] + shift, 3), "end": round(w["end"] + shift, 3)} for w in twin["words"]]
        before = lines[k - 1]["words"][-1]["end"] if k and lines[k - 1]["words"] else float("-inf")
        after = lines[k + 1]["words"][0]["start"] if k + 1 < len(lines) and lines[k + 1]["words"] else float("inf")
        if laid[0]["start"] >= before and laid[-1]["end"] <= after:
            found[k] = {**line, "words": laid}
    return found


def follow_repeats(lines: list[dict], second: list[dict], heard: list[dict]) -> list[dict]:
    """A repeat Whisper does not hear laid like its heard twin, where the second aligner puts it (_repeat_moves);
    `lines` itself when none moves."""
    moves = _repeat_moves(lines, second, heard)
    return [moves.get(k, ln) for k, ln in enumerate(lines)] if moves else lines


def repeats_off(lines: list[dict], second: list[dict], heard: list[dict]) -> list[tuple[float, str]]:
    """(start, note) of each repeat shown off from where it is laid like its heard twin. `lines` without backing."""
    return [
        (
            lines[k]["words"][0]["start"],
            f"«{lines[k]['text']}» sung like its heard repeat from {ln['words'][0]['start']:.2f}",
        )
        for k, ln in _repeat_moves(lines, second, heard).items()
    ]


MIN_HUM = 0.3  # a vocalise is laid into a span this long at least


def heard_hums(lines: list[dict], heard: list[dict]) -> dict[int, dict]:
    """Each shown vocalise line («У-у-у-у-у») with the vocalise of its letter Whisper hears nearest it (within
    SNAP_REACH), each heard one given to one line. The aligner cannot place a held letter, Whisper often hears it."""
    hums = [h for h in heard if is_vocalise([h])]
    found: dict[int, dict] = {}
    for k, line in enumerate(lines):
        words = lead(line)["words"]
        if not words or not is_vocalise(words):
            continue
        start, letter = words[0]["start"], plain(words[0]["text"])[:1]
        near = [
            h
            for h in hums
            if plain(h["text"])[:1] == letter and abs(h["start"] - start) <= SNAP_REACH and h not in found.values()
        ]
        if near:
            found[k] = min(near, key=lambda h: abs(h["start"] - start))
    return found


def place_hums(lines: list[dict], heard: list[dict]) -> list[dict]:
    """Each vocalise line laid over the vocalise Whisper hears for it (heard_hums), when its start is over WORD_TIME
    off, within the lines next to it; `lines` itself when none moves."""
    out = list(lines)
    for k, hum in heard_hums(lines, heard).items():
        if abs(lead(lines[k])["words"][0]["start"] - hum["start"]) <= WORD_TIME:
            continue
        start = max(hum["start"], out[k - 1]["words"][-1]["end"] if k else 0.0)
        end = min(hum["end"], out[k + 1]["words"][0]["start"] if k + 1 < len(out) else hum["end"])
        if end - start >= MIN_HUM:
            out[k] = _shifted(lines[k], 0.0, start, end)
    return lines if out == lines else out


def hums_off(lines: list[dict], heard: list[dict]) -> list[tuple[float, str]]:
    """(start, note) of each shown vocalise whose start is over WORD_TIME off the vocalise Whisper hears for it.
    `lines` without backing."""
    return [
        (lines[k]["words"][0]["start"], f"«{lines[k]['text']}» lit at a vocalise heard at {hum['start']:.2f}")
        for k, hum in heard_hums(lines, heard).items()
        if abs(lines[k]["words"][0]["start"] - hum["start"]) > WORD_TIME
    ]


def hums_on_words(lines: list[dict], heard: list[dict]) -> list[tuple[float, str]]:
    """(start, note) of each shown vocalise («У-у-у-у») lit where Whisper hears the first word of the next line, which is
    shown later: the vocalise took that line's place and the lines after it run a slot late. `lines` without backing."""
    found = []
    for line, nxt in zip(lines, lines[1:], strict=False):
        if not line["words"] or not nxt["words"] or not is_vocalise(line["words"]):
            continue
        start, end, first = line["words"][0]["start"], line["words"][-1]["end"], nxt["words"][0]
        if any(
            same_word(m["text"], first["text"])
            and m["start"] < end
            and m["end"] > start
            and m["start"] < first["start"] - WORD_TIME
            for m in heard
        ):
            found.append((start, f"«{line['text']}» lit where «{nxt['text']}» is sung"))
    return found
