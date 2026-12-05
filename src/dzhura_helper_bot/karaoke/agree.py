"""Where Whisper's word times and ours agree: the other marks are read only for a song where they differ."""

import re
from collections.abc import Container
from difflib import SequenceMatcher
from itertools import combinations
from statistics import median

import numpy as np

from dzhura_helper_bot.karaoke.align import is_heard_hum, is_hum, is_vocalise, lead, spread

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
        if b and h and _ends_early(w, b, h):
            w["end"] = round((b["end"] + h["end"]) / 2, 3)
            moved = True
            continue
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


def _ends_early(w: dict, b: dict, h: dict) -> bool:
    """Both other marks start the word where we do and end it, agreeing, more than WORD_TIME before us."""
    same_start = all(abs(m["start"] - w["start"]) <= WORD_TIME for m in (b, h))
    return same_start and abs(b["end"] - h["end"]) <= WORD_TIME and all(w["end"] - m["end"] > WORD_TIME for m in (b, h))


def start_at_voice(lines: list[dict], second: list[dict], voiced: np.ndarray | None) -> list[dict]:
    """The lines with each shown word begun over silence (`voiced`: 1/20 s frames) started where the second aligner
    starts it, later and where the voice is, when it ends the word as we do: ours began in the pause before the
    singing (ТЕХНО 0:17 «Вона»). `lines` itself when none moved, or with no `voiced` (no word over silence)."""
    if voiced is None:
        return lines
    out = []
    for ln in lines:
        shown = len(lead(ln)["words"])
        words = [dict(w) for w in ln["words"]]
        for w in words[:shown]:
            b = nearest(second, w["text"], w["start"])
            if b is None or not w["start"] + WORD_TIME < b["start"] < w["end"] or abs(b["end"] - w["end"]) > WORD_TIME:
                continue
            a, c = int(w["start"] * 20), int(b["start"] * 20)
            if voiced[a:c].mean() < 0.5 and voiced[c : c + 4].any():
                w["start"] = b["start"]
        out.append({**ln, "words": words} if words != ln["words"] else ln)
    return lines if out == lines else out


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


SPLIT_GAP = 4.0  # a pause this long between two words of one line: the aligner laid its parts on two repeats


def split_at(line: dict) -> int | None:
    """The index of the first word after the longest pause over SPLIT_GAP inside the line, else None. A line with
    backing is left alone: its brackets may sit far from its words."""
    words = line["words"]
    if len(lead(line)["words"]) != len(words):
        return None
    gaps = [(b["start"] - a["end"], i + 1) for i, (a, b) in enumerate(zip(words, words[1:], strict=False))]
    gap, at = max(gaps, default=(0.0, 0))
    return at if gap > SPLIT_GAP else None


def _agreed(words: list[dict], marks: list[dict]) -> int:
    """How many of the words another model has within WORD_TIME of where we put them."""
    return sum(
        1 for w in words if (m := nearest(marks, w["text"], w["start"])) and abs(m["start"] - w["start"]) <= WORD_TIME
    )


def join_split(lines: list[dict], marks: list[dict]) -> list[dict]:
    """Each line split over two repeats (split_at) joined: the part fewer of its words another model (`marks`) agrees
    with is moved next to the other, its gaps kept, when it then stays clear of the lines next to it. `lines` itself
    when none moves."""
    out = list(lines)
    for k, line in enumerate(lines):
        at = split_at(line)
        if at is None:
            continue
        first, rest = line["words"][:at], line["words"][at:]
        kept_first, kept_rest = _agreed(first, marks), _agreed(rest, marks)
        if kept_first == kept_rest:
            continue
        if kept_rest > kept_first:
            first = _moved(first, rest[0]["start"] - first[-1]["end"])
            if k and first[0]["start"] < out[k - 1]["words"][-1]["end"]:
                continue
        else:
            rest = _moved(rest, first[-1]["end"] - rest[0]["start"])
            if k + 1 < len(lines) and rest[-1]["end"] > lines[k + 1]["words"][0]["start"]:
                continue
        out[k] = {**line, "words": [*first, *rest]}
    return lines if out == lines else out


def _moved(words: list[dict], shift: float) -> list[dict]:
    return [{**w, "start": round(w["start"] + shift, 3), "end": round(w["end"] + shift, 3)} for w in words]


MIN_HUM = 0.3  # a vocalise is laid into a span this long at least


def _runs(lines: list[dict]) -> list[list[int]]:
    """The indexes of each run of hum lines next to each other (is_hum), in order."""
    runs: list[list[int]] = []
    for k, line in enumerate(lines):
        if not is_hum(lead(line)["words"]):
            continue
        if runs and runs[-1][-1] == k - 1:
            runs[-1].append(k)
        else:
            runs.append([k])
    return runs


def heard_hums(lines: list[dict], heard: list[dict]) -> dict[int, dict]:
    """Each shown hum line («У-у-у-у-у», «Ой, йо-йо-йой») with the hum of its letter Whisper hears for it. The
    aligner cannot place a held sound, Whisper often hears it. A run of hum lines takes, in order, the heard hums
    within SNAP_REACH of it that lie nearest its lines: Whisper may hear a hum the lyrics lack (ШОВКОВИЦЯ 1:32)."""
    hums = [h for h in heard if is_heard_hum(h)]
    found: dict[int, dict] = {}
    for run in _runs(lines):
        starts = [lead(lines[k])["words"][0]["start"] for k in run]
        letters = {plain(lead(lines[k])["words"][0]["text"])[:1] for k in run}
        low = min(starts[0] - SNAP_REACH, lines[run[0] - 1]["words"][0]["start"] if run[0] else 0.0)
        near = [h for h in hums if plain(h["text"])[:1] in letters and low <= h["start"] <= starts[-1] + SNAP_REACH]
        if len(near) == len(run):  # as many heard as shown: in order
            found.update(dict(zip(run, near, strict=True)))
            continue
        if len(near) < len(run):  # fewer heard than shown: each heard hum goes to the line nearest it, in order
            picks = [min(range(len(run)), key=lambda i, h=h: abs(starts[i] - h["start"])) for h in near]
            if picks == sorted(set(picks)):
                found.update({run[i]: h for i, h in zip(picks, near, strict=True)})
            continue
        best = min(
            combinations(near, len(run)), key=lambda c: sum(abs(h["start"] - t) for h, t in zip(c, starts, strict=True))
        )
        found.update(dict(zip(run, best, strict=True)))
    return {k: h for k, h in found.items() if plain(h["text"])[:1] == plain(lead(lines[k])["words"][0]["text"])[:1]}


def place_hums(lines: list[dict], heard: list[dict], voiced: np.ndarray | None = None) -> list[dict]:
    """Each hum line laid over the hum Whisper hears for it (heard_hums), when its start is over WORD_TIME off, between
    the lines next to it as they are laid (ШОВКОВИЦЯ 1:40: up to where the next hum line stays, when it is too near its
    hum to move); a word line's last word held into the hum ends where the hum starts. Given `voiced`, then each hum
    Whisper does not hear started where its voice begins (start_hums_at_voice). `lines` itself when none moves."""
    found = heard_hums(lines, heard)
    moves = {k for k, hum in found.items() if abs(lead(lines[k])["words"][0]["start"] - hum["start"]) > WORD_TIME}
    out = list(lines)
    for k in sorted(moves):
        hum = found[k]
        if k and k - 1 not in found:
            out[k - 1] = _cut(out[k - 1], hum["start"])
        start = max(hum["start"], out[k - 1]["words"][-1]["end"] if k else 0.0)
        nxt = (
            found[k + 1]["start"] if k + 1 in moves else lines[k + 1]["words"][0]["start"] if k + 1 < len(out) else None
        )
        end = min(hum["end"], nxt) if nxt is not None else hum["end"]
        if end - start >= MIN_HUM:
            out[k] = _shifted(lines[k], 0.0, start, end)
    placed = lines if out == lines else out
    return placed if voiced is None else start_hums_at_voice(placed, heard, voiced)


HUM_GAP = 0.3  # seconds of silence before a stretch of voice: a new sound starts there


def _voice_start(voiced: np.ndarray, at: float, after: float) -> float | None:
    """Where the stretch of voice (1/20 s frames) sounding at `at` began, when that is after `after` and past a
    silence of HUM_GAP; else None."""
    i = int(at * 20)
    if i >= len(voiced) or not voiced[i]:
        return None
    while i and voiced[i - 1]:
        i -= 1
    gap = round(HUM_GAP * 20)
    if i < gap or voiced[i - gap : i].any() or i / 20 < after:
        return None
    return i / 20


def hums_late(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> dict[int, float]:
    """Each hum line Whisper hears no hum for (heard_hums), lit over WORD_TIME after the stretch of voice it is in
    began, after the line before: index → where that voice begins (ШОВКОВИЦЯ 0:08, the second «Ой, йо-йо-йой»)."""
    found = heard_hums(lines, heard)
    late = {}
    for k, ln in enumerate(lines):
        words = lead(ln)["words"]
        if k in found or not is_hum(words):
            continue
        after = lead(lines[k - 1])["words"][-1]["end"] if k else 0.0
        begin = _voice_start(voiced, words[0]["start"], after)
        if begin is not None and words[0]["start"] - begin > WORD_TIME:
            late[k] = begin
    return late


def start_hums_at_voice(lines: list[dict], heard: list[dict], voiced: np.ndarray) -> list[dict]:
    """Each late hum line (hums_late) laid from where its voice begins to where it ends now. `lines` itself when none."""
    out = list(lines)
    for k, begin in hums_late(lines, heard, voiced).items():
        out[k] = _shifted(lines[k], 0.0, begin, lead(lines[k])["words"][-1]["end"])
    return lines if out == lines else out


def _cut(line: dict, at: float) -> dict:
    """The line with its last word ending by `at`, when that word starts before it; its words spread up to `at` when
    a word before held over it (ШОВКОВИЦЯ 1:32: «Рана» held 4 s over the hum after it); else the line itself."""
    last, start = line["words"][-1], line["words"][0]["start"]
    if last["start"] + MIN_HUM <= at < last["end"]:
        return {**line, "words": [*line["words"][:-1], {**last, "end": at}]}
    if start + MIN_HUM * len(lead(line)["words"]) <= at < last["end"]:
        return _shifted(line, 0.0, start, at)
    return line


def hums_off(lines: list[dict], heard: list[dict], skip: Container[int] = ()) -> list[tuple[float, str]]:
    """(start, note) of each shown vocalise whose start is over WORD_TIME off the vocalise Whisper hears for it, but
    the lines numbered in `skip`. `lines` without backing."""
    return [
        (lines[k]["words"][0]["start"], f"«{lines[k]['text']}» lit at a vocalise heard at {hum['start']:.2f}")
        for k, hum in heard_hums(lines, heard).items()
        if k not in skip and abs(lines[k]["words"][0]["start"] - hum["start"]) > WORD_TIME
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
