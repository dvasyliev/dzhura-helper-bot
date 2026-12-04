from dzhura_helper_bot.karaoke.singers import MAX_SINGERS, TOGETHER
from dzhura_helper_bot.karaoke.subtitles import COLOUR_NAMES, PALETTE, build_ass


def line(text: str, start: float, end: float, singer: int | None = None) -> dict:
    ln: dict = {"text": text, "start": start, "end": end, "words": [{"text": text, "start": start, "end": end}]}
    if singer is not None:
        ln["singer"] = singer
    return ln


def events(ass: str, style: str) -> list[str]:
    return [e for e in ass.split("[Events]")[1].splitlines() if f",{style}," in e]


def test_palette_distinct() -> None:
    assert len(set(PALETTE)) == len(COLOUR_NAMES) == MAX_SINGERS + 1 and PALETTE[0] == "&H00E0901E&"


def test_together_is_green() -> None:
    assert COLOUR_NAMES[TOGETHER] == "green"
    ass = build_ass([line("Раз", 10, 11, 0), line("Два", 14, 15, TOGETHER)], 1280, 720, "T")
    assert f"\\1c{PALETTE[TOGETHER]}" in events(ass, "Lyric")[1]


def test_solo_unchanged() -> None:
    plain = build_ass([line("Раз", 10, 11), line("Два", 14, 15)], 1280, 720, "T")
    zero = build_ass([line("Раз", 10, 11, 0), line("Два", 14, 15, 0)], 1280, 720, "T")
    assert plain == zero
    assert not any("\\1c" in e for e in events(plain, "Lyric") + events(plain, "Marker"))


def test_second_singer_colour() -> None:
    ass = build_ass([line("Раз", 10, 11, 0), line("Два", 14, 15, 1)], 1280, 720, "T")
    lyric = events(ass, "Lyric")
    assert f"\\1c{PALETTE[1]}" in lyric[1] and "\\1c" not in lyric[0]
    marker = [e for e in events(ass, "Marker") if "0:00:1" in e.split(",")[1]][-1]
    assert f"\\1c{PALETTE[1]}\\2c{PALETTE[1]}" in marker
