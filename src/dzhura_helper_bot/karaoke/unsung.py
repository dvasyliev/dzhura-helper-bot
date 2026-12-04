"""A lyric line's last words not sung in one place: ШОВКОВИЦЯ 2:20 sings «Ой, зацвіла шовковиця» and goes straight on to
the next line, where the lyrics (and the other choruses) have «…шовковиця на околицях». The video shows only what is
sung there."""

from difflib import SequenceMatcher

from dzhura_helper_bot.karaoke.agree import plain

ALIKE = 0.7  # a heard word this like a lyric word (difflib ratio, plain text) is that word: «заспокойться»
REACH = 1.0  # seconds: a heard word this near a shown word may be it
LETTERS = 4  # a shorter tail («а», «ти») Whisper may just miss


def _same(a: str, b: str) -> bool:
    return SequenceMatcher(None, plain(a), plain(b)).ratio() >= ALIKE


def _alike(heard: dict, word: dict) -> bool:
    return abs(heard["start"] - word["start"]) < REACH and _same(heard["text"], word["text"])


def _heard_at(heard: list[dict], word: dict) -> int | None:
    near = [i for i, h in enumerate(heard) if _alike(h, word)]
    return min(near, key=lambda i: abs(heard[i]["start"] - word["start"])) if near else None


def _holds_tail(heard: dict, before: dict, tail: list[dict]) -> bool:
    """Whisper's word is the tail's own word, or the word before and the tail as one («Камера-мотор»)."""
    joined = before["text"] + "".join(w["text"] for w in tail)
    return _same(heard["text"], joined) or any(plain(heard["text"]) == plain(w["text"]) for w in tail)


def unsung_tails(lines: list[dict], heard: list[dict]) -> dict[int, tuple[int, int]]:
    """Line index → (how many of its last words are not sung, the heard index of the word before them): Whisper
    (`heard`) hears that word and right after it the next line's first word, nothing between. A heard word that is
    also the first unsung one («Я на даху, на даху я!» then «Я на даху…») may be either, so it proves nothing; a word
    before that holds the tail (_holds_tail) or a tail under LETTERS letters neither."""
    found = {}
    for k, (ln, nxt) in enumerate(zip(lines, lines[1:], strict=False)):
        words = ln["words"]
        for n in range(1, len(words)):
            i = _heard_at(heard, words[-n - 1])
            tail = words[-n:]
            if i is None or i + 1 >= len(heard) or len(plain("".join(w["text"] for w in tail))) < LETTERS:
                continue
            after = heard[i + 1]
            sung = _same(after["text"], tail[0]["text"]) or _holds_tail(heard[i], words[-n - 1], tail)
            if _alike(after, nxt["words"][0]) and not sung:
                found[k] = (n, i)
                break
    return found


def unsung_notes(lines: list[dict], heard: list[dict]) -> list[tuple[float, str]]:
    """(time, note) for each line's last words not sung (unsung_tails)."""
    notes = []
    for k, (n, i) in unsung_tails(lines, heard).items():
        tail = lines[k]["words"][-n:]
        words = " ".join(w["text"] for w in tail)
        notes.append(
            (tail[0]["start"], f"«{words}» of «{lines[k]['text']}» not sung: «{heard[i + 1]['text']}» follows")
        )
    return notes


def cut_unsung(lines: list[dict], heard: list[dict]) -> list[dict]:
    """The lines without their last words not sung (unsung_tails); the word before them holds to where Whisper hears
    it end, before the next line. `lines` itself comes back when there are none."""
    tails = unsung_tails(lines, heard)
    if not tails:
        return lines
    out = list(lines)
    for k, (n, i) in tails.items():
        words = [dict(w) for w in lines[k]["words"][:-n]]
        end = min(heard[i]["end"], lines[k + 1]["words"][0]["start"])
        words[-1]["end"] = max(words[-1]["end"], end)
        out[k] = {**lines[k], "text": " ".join(w["text"] for w in words), "words": words}
    return out
