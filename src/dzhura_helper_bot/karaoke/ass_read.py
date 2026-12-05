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
    """Each lyric line's show and hide time and its words' fill times, read from the \\k waits and \\kf fills."""
    out = []
    for show, hide, style, text in events(ass):
        if style != "Lyric":
            continue
        t, words = show, []
        for tag, centis, word in re.findall(r"\{\\(kf|k)(\d+)\}([^{]*)", text):
            if tag == "kf":
                words.append((word.strip(), t, t + int(centis) / 100))
            t += int(centis) / 100
        if words:
            out.append((show, hide, words))
    return out
