import io
import json
import sys
from pathlib import Path

import pytest

from dzhura_helper_bot.summary import transcript
from dzhura_helper_bot.summary.transcript import (
    Progress,
    choose_automatic,
    choose_subtitles,
    group_lines,
    json3_lines,
    stamp,
)


def test_json3_lines_joins_segments_and_skips_blank_events() -> None:
    data = {
        "events": [
            {"tStartMs": 1000, "segs": [{"utf8": "Hello"}, {"utf8": " world"}]},
            {"tStartMs": 2000, "aAppend": 1, "segs": [{"utf8": "\n"}]},
            {"tStartMs": 3500},
            {"tStartMs": 4000, "segs": [{"utf8": "again"}]},
        ]
    }
    assert json3_lines(data) == [(1.0, "Hello world"), (4.0, "again")]


def test_group_lines_starts_a_new_line_every_30_seconds() -> None:
    lines = [(0.0, "a"), (10.0, "b"), (31.0, "c"), (3700.0, "d")]
    assert group_lines(lines) == ["[0:00] a b", "[0:31] c", "[1:01:40] d"]


def test_stamp() -> None:
    assert stamp(65) == "1:05"
    assert stamp(3725) == "1:02:05"


def test_choose_subtitles_prefers_the_video_language() -> None:
    assert choose_subtitles("en", {"de": [], "en": []}) == "en"
    assert choose_subtitles("uk", {"uk-UA": []}) == "uk-UA"
    assert choose_subtitles("en-US", {"de": [], "en": []}) == "en"
    assert choose_subtitles("en", {"de": []}) == "de"
    assert choose_subtitles(None, {"de": []}) == "de"
    assert choose_subtitles("en", {}) is None


def test_choose_automatic_takes_the_original_track_of_the_video_language() -> None:
    assert choose_automatic("uk", {"en": [], "uk": [], "uk-orig": []}) == "uk-orig"
    assert choose_automatic("uk-UA", {"en": [], "uk": []}) == "uk"
    assert choose_automatic("uk", {"en": [], "de": []}) is None
    assert choose_automatic(None, {"uk-orig": []}) is None


def test_progress_prints_each_whole_percent_once(capsys: pytest.CaptureFixture[str]) -> None:
    with Progress(total=200) as bar:
        bar.update(1)
        bar.update(1)
        bar.update(98)
        bar.update(100)
    printed = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert printed == [{"progress": 1}, {"progress": 50}, {"progress": 100}]


def test_main_transcribes_a_local_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    source = tmp_path / "source.ogg"
    source.write_bytes(b"x")
    monkeypatch.setattr(transcript, "whisper_lines", lambda audio: (["[0:00] hi"], "en"))
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"file": str(source), "dir": str(tmp_path)})))
    transcript.main()
    assert (tmp_path / "transcript.txt").read_text(encoding="utf-8") == "[0:00] hi\n"
    printed = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert printed == [{"step": "whisper"}, {"source": "whisper", "language": "en"}]
    assert source.exists()
