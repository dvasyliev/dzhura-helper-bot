import json
import wave
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.align import SAMPLE_RATE
from dzhura_helper_bot.karaoke.subtitles import ts
from dzhura_helper_bot.karaoke.verify import (
    Problem,
    check_ass,
    check_lines,
    check_no_text,
    check_song,
    check_sync,
)

ASS = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"


def lyric(show: float, hide: float, *words: tuple[str, float, float]) -> str:
    """A Lyric event as build_ass writes it: \\k waits and \\kf fills, counted from the time the line shows."""
    parts, cursor = ["{\\an2\\pos(640,600)\\fad(150,150)}"], round(show * 100)
    for text, start, end in words:
        if round(start * 100) > cursor:
            parts.append(f"{{\\k{round(start * 100) - cursor}}}")
            cursor = round(start * 100)
        parts.append(f"{{\\kf{round(end * 100) - cursor}}}{text} ")
        cursor = round(end * 100)
    return f"Dialogue: 2,{ts(show)},{ts(hide)},Lyric,,0,0,0,,{''.join(parts).rstrip()}\n"


def line(text: str, start: float, end: float, singer: int = 0, lrc: float | None = None) -> dict:
    return {"text": text, "singer": singer, "lrc_start": lrc, "words": [{"text": text, "start": start, "end": end}]}


def test_problem_reads_as_time_and_text() -> None:
    assert (
        str(Problem("hang", 5.26, "«Раз» stays 4.7 s after it is sung")) == "0:05.26 «Раз» stays 4.7 s after it is sung"
    )


def test_hang() -> None:
    problems = check_ass(ASS + lyric(10.0, 16.7, ("Раз", 10.5, 11.0), ("два", 11.2, 12.0)), [])
    assert [p.check for p in problems] == ["hang"]
    assert 12.0 <= problems[0].at <= 16.7 and "4.7 s" in problems[0].text


def test_early() -> None:
    problems = check_ass(ASS + lyric(0.5, 11.0, ("Раз", 10.0, 10.5)), [])
    assert [p.check for p in problems] == ["early"]
    assert 0.5 <= problems[0].at <= 10.0 and "9.5 s" in problems[0].text


def test_within_show_ahead_and_hide_after_is_fine() -> None:
    assert check_ass(ASS + lyric(7.0, 11.5, ("Раз", 10.0, 10.5)), []) == []


def vocals(*sung: tuple[float, float], seconds: int = 30) -> np.ndarray:
    samples = np.zeros(SAMPLE_RATE * seconds, dtype=np.float32)
    for a, b in sung:
        samples[int(a * SAMPLE_RATE) : int(b * SAMPLE_RATE)] = 0.3
    return samples


SHOWN = ASS + lyric(1.0, 10.5, ("Раз", 1.0, 10.0))


def test_no_text_on_a_loud_stretch_with_no_line() -> None:
    problems = check_no_text(SHOWN, vocals((1.0, 10.0), (15.0, 18.0)))
    assert [p.check for p in problems] == ["no-text"] and abs(problems[0].at - 15.0) < 0.15


def test_no_text_counts_the_count_in_pause() -> None:
    problems = check_no_text(ASS + lyric(3.0, 12.5, ("Раз", 3.0, 12.0)), vocals((1.0, 10.0), (15.0, 18.0)), 2.0)
    assert [p.check for p in problems] == ["no-text"] and abs(problems[0].at - 17.0) < 0.15


def test_no_text_short_stretch_is_fine() -> None:
    assert check_no_text(SHOWN, vocals((1.0, 10.0), (15.0, 16.5))) == []


def test_lines_without_lrc_times_still_get_the_other_checks() -> None:
    lines = [line("a", 1.0, 3.0), line("b", 2.0, 4.0)]
    problems = check_lines(lines, [line("a", 0, 0), line("b", 0, 0)])
    assert [p.check for p in problems] == ["overlap"]


def beat(seconds: float, sr: int = 11025, delay: float = 0.0) -> np.ndarray:
    """Clicks at 0, 0.5 and 1.25 s of every 2 s: a beat that repeats each 2 s, starting `delay` s in."""
    rng = np.random.default_rng(0)
    out = np.zeros(int(seconds * sr), dtype=np.float32)
    burst = (rng.standard_normal(int(0.02 * sr)) * 0.5).astype(np.float32)
    for bar in np.arange(0, seconds, 2.0):
        for click in (0.0, 0.5, 1.25):
            at = int((bar + click + delay) * sr)
            if at + len(burst) <= len(out):
                out[at : at + len(burst)] = burst
    return out


def test_sound_sync_ignores_a_whole_bar_shift() -> None:
    assert check_sync(beat(45, delay=2.0), beat(45), 0.0) == []


def test_sound_sync_catches_a_small_shift() -> None:
    problems = check_sync(beat(45, delay=0.3), beat(45), 0.0)
    assert [p.check for p in problems] == ["sound-sync"] and "+0.30 s" in problems[0].text


def test_check_song_times_are_on_the_video(tmp_path: Path) -> None:
    """Word checks run in the song's time, the ASS is on the video: both come out after the 2 s count-in."""
    (tmp_path / "stems").mkdir()
    with wave.open(str(tmp_path / "stems" / "vocals.wav"), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        f.writeframes((vocals((1.0, 3.0), seconds=10) * 32767).astype(np.int16).tobytes())
    lines = [line("Раз", 1.0, 2.0), line("Два", 6.0, 6.5)]  # «Два» is where no one sings
    (tmp_path / "aligned.json").write_text(json.dumps(lines), encoding="utf-8")
    (tmp_path / "lyrics.json").write_text(json.dumps([line("Раз", 0, 0), line("Два", 0, 0)]), encoding="utf-8")
    (tmp_path / "countin.json").write_text(json.dumps({"pause": 2.0, "beats": []}), encoding="utf-8")
    markers = "".join(f"Dialogue: 2,{ts(t - 1)},{ts(t + 0.05)},Marker,,0,0,0,,\n" for t in (3.0, 8.0))
    hangs = lyric(7.5, 13.0, ("Два", 8.0, 8.5))  # 4.5 s after «Два» on the video
    (tmp_path / "karaoke.ass").write_text(ASS + lyric(3.0, 4.2, ("Раз", 3.0, 4.0)) + hangs + markers, encoding="utf-8")
    problems = check_song(str(tmp_path))
    assert sorted((p.check, p.at) for p in problems) == [("hang", 10.75), ("misplaced-word", 8.0), ("silent-word", 8.0)]
