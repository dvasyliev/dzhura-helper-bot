import json
import subprocess
from pathlib import Path

import pytest

from dzhura_helper_bot.karaoke import timing
from dzhura_helper_bot.karaoke.subtitles import build_ass
from dzhura_helper_bot.karaoke.timing import fill_times, marks


def song(shift: float = 0.0) -> list[dict]:
    words = [("Раз", 1.0, 1.6), ("два", 1.8, 2.4), ("три", 2.6, 3.2)]
    ws = [{"text": t, "start": s + shift, "end": e + shift} for t, s, e in words]
    return [{"text": "Раз два три", "words": ws}]


def render(tmp_path: Path, ass: str) -> str:
    (tmp_path / "karaoke.ass").write_text(ass, encoding="utf-8")
    video = str(tmp_path / "clip.mp4")
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=640x360:d=5", "-vf", "ass=karaoke.ass", video],
        cwd=tmp_path,
        check=True,
        timeout=60,
    )
    return video


def test_fill_runs_on_time_on_a_rendered_clip(tmp_path: Path) -> None:
    ass = build_ass(song(), 640, 360, "T")
    times = fill_times(render(tmp_path, ass), ass)
    assert [t[0] for t in times] == ["Раз", "два", "три"]
    assert all(start is not None and end is not None for _, _, start, end in times)
    assert all(abs(start) < 0.3 and abs(end) < 0.3 for _, _, start, end in times)  # type: ignore[arg-type]


def test_fill_shows_a_clip_rendered_from_shifted_words(tmp_path: Path) -> None:
    video = render(tmp_path, build_ass(song(0.6), 640, 360, "T"))
    times = fill_times(video, build_ass(song(), 640, 360, "T"))
    assert all(start is not None and start > 0.4 for _, _, start, _ in times)


def test_fill_is_measured_only_while_its_line_is_shown(tmp_path: Path) -> None:
    # ІКОНА 3:03: «Просто знайомі» shows where «Для неї я просто знайомий» was filled a moment before
    head = build_ass(song(), 640, 360, "T").split("[Events]")[0]
    rows = [
        "Dialogue: 2,0:00:00.00,0:00:01.50,Lyric,,0,0,0,,{\\an2\\pos(320,280)}{\\k10}{\\kf60}Раз",
        "Dialogue: 2,0:00:01.50,0:00:04.00,Lyric,,0,0,0,,{\\an2\\pos(320,280)}{\\k50}{\\kf60}Два",
    ]
    ass = head + "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    ass += "\n".join(rows) + "\n"

    times = fill_times(render(tmp_path, ass), ass)

    assert [t[0] for t in times] == ["Раз", "Два"]
    assert all(start is not None and abs(start) < 0.3 for _, _, start, _ in times)


def test_fill_is_seen_in_a_second_singers_colour(tmp_path: Path) -> None:
    # Перша дискотека: the chorus is the second singer's, filled orange; every word of it read as never filled
    head = build_ass(song(), 640, 360, "T").split("[Events]")[0]
    row = "Dialogue: 2,0:00:00.00,0:00:04.00,Lyric,,0,0,0,,{\\an2\\pos(320,280)\\1c&H001A8CFF&}{\\k50}{\\kf60}Раз"
    ass = head + "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    ass += row + "\n"

    times = fill_times(render(tmp_path, ass), ass)

    assert [t[0] for t in times] == ["Раз"]
    assert all(start is not None and abs(start) < 0.3 for _, _, start, _ in times)


def folder(tmp_path: Path, language: str = "uk") -> Path:
    (tmp_path / "listen.json").write_text(json.dumps({"language": language}), encoding="utf-8")
    words = [{"text": t, "start": s, "end": s + 0.4} for t, s in [("Раз", 1.0), ("(о-о)", 1.5), ("два", 2.0)]]
    (tmp_path / "aligned.json").write_text(json.dumps([{"text": "Раз (о-о) два", "words": words}]), encoding="utf-8")
    return tmp_path


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    made: list[str] = []

    def second(_wav: str, words: list[str]) -> list[dict]:
        made.append("second")
        return [{"i": i, "text": w, "start": float(i), "end": i + 0.5} for i, w in enumerate(words)]

    def heard(_wav: str, _language: str) -> list[dict]:
        made.append("heard")
        return [{"text": "Раз", "start": 1.0, "end": 1.4}]

    monkeypatch.setattr(timing, "_second", second)
    monkeypatch.setattr(timing, "_heard", heard)
    return made


def test_marks_align_the_full_lines_and_return_only_the_shown_words(tmp_path: Path, calls: list[str]) -> None:
    found = marks(str(folder(tmp_path)))
    assert found is not None
    second, heard = found
    assert [w["text"] for w in second] == ["Раз", "два"]
    assert heard == [{"text": "Раз", "start": 1.0, "end": 1.4}]
    assert calls == ["heard", "second"]


def test_marks_are_reused_while_the_words_stay_the_same(tmp_path: Path, calls: list[str]) -> None:
    work = folder(tmp_path)
    first = marks(str(work))
    assert marks(str(work)) == first
    assert calls == ["heard", "second"]
    lines = json.loads((work / "aligned.json").read_text(encoding="utf-8"))
    lines[0]["words"][2]["text"] = "три"
    (work / "aligned.json").write_text(json.dumps(lines), encoding="utf-8")
    marks(str(work))
    assert calls == ["heard", "second", "second"]


def test_ad_lib_lines_do_not_change_the_second_aligners_input(tmp_path: Path, calls: list[str]) -> None:
    work = folder(tmp_path)
    first = marks(str(work))
    lines = json.loads((work / "aligned.json").read_text(encoding="utf-8"))
    adlib = {"text": "а-а", "adlib": True, "words": [{"text": "а-а", "start": 5.0, "end": 5.5, "score": None}]}
    (work / "aligned.json").write_text(json.dumps([*lines, adlib]), encoding="utf-8")
    assert marks(str(work)) == first
    assert calls == ["heard", "second"]


def test_marks_skip_a_song_that_is_not_ukrainian(tmp_path: Path, calls: list[str]) -> None:
    assert marks(str(folder(tmp_path, "en"))) is None
    assert calls == []


def test_marks_take_whispers_words_from_listen_json_without_a_second_run(tmp_path: Path, calls: list[str]) -> None:
    work = folder(tmp_path)
    words = [{"text": "Раз", "start": 1.0, "end": 1.4}]
    (work / "listen.json").write_text(json.dumps({"language": "uk", "words": words}), encoding="utf-8")
    found = marks(str(work))
    assert found is not None and found[1] == words
    assert calls == ["second"]  # "heard" never ran


def test_heard_marks_of_a_song_that_is_not_ukrainian_is_none(tmp_path: Path, calls: list[str]) -> None:
    assert timing.heard_marks(str(folder(tmp_path, "en"))) is None


def test_heard_marks_kept_from_an_older_run_drop_whispers_made_up_phrases(tmp_path: Path, calls: list[str]) -> None:
    # Сексуальна 0:57: an older listen.json has no words, and the kept run's «Дякую за перегляд!» became an ad-lib
    work = folder(tmp_path)
    heard = [
        {"text": "Дякую", "start": 54.82, "end": 56.22},
        {"text": "за", "start": 56.22, "end": 57.62},
        {"text": "перегляд!", "start": 57.62, "end": 57.68},
        {"text": "Раз", "start": 60.0, "end": 60.4},
    ]
    (work / "marks.json").write_text(json.dumps({"heard": heard}), encoding="utf-8")
    assert timing.heard_marks(str(work)) == heard[3:]
    assert calls == []
