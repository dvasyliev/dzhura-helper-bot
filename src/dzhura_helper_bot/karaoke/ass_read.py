"""Reads the subtitle file `subtitles.py` writes: its events and the fill times of its lyric lines."""

import re


def events(ass: str) -> list[tuple[float, float, str, str]]:
    def secs(t: str) -> float:
        h, m, s = t.split(":")
        return int(h) * 3600 + int(m) * 60 + float(s)

    out = []
    for row in ass.split("[Events]")[1].splitlines():
        if row.startswith("Dialogue:"):
            parts = row.split(",", 9)
            out.append((secs(parts[1]), secs(parts[2]), parts[3], parts[9]))
    return out


def lyrics(ass: str) -> list[tuple[float, float, list[tuple[str, float, float]]]]:
    """Each lyric line's show and hide time and its words' fill times, read from the \\k waits and \\kf fills; a
    fill right after one with no space after it is the next syllable of the same word."""
    out = []
    for show, hide, style, text in events(ass):
        if style != "Lyric":
            continue
        t, words, joined = show, [], False
        for tag, centis, piece in re.findall(r"\{\\(kf|k)(\d+)\}([^{]*)", text):
            if tag == "kf" and joined:
                word, start, _ = words.pop()
                words.append((word + piece.strip(), start, t + int(centis) / 100))
            elif tag == "kf":
                words.append((piece.strip(), t, t + int(centis) / 100))
            joined = tag == "kf" and not piece.endswith(" ")
            t += int(centis) / 100
        if words:
            out.append((show, hide, words))
    return out
