import json
import os
import subprocess
import tempfile

import pytest

from dzhura_helper_bot.karaoke.storyboard import _expected, storyboard
from dzhura_helper_bot.karaoke.subtitles import build_ass

SIZE = (1280, 720)
LINES = [
    {
        "text": f"Line {i}",
        "words": [
            {"text": "Line", "start": i * 0.3, "end": i * 0.3 + 0.15},
            {"text": str(i), "start": i * 0.3 + 0.15, "end": i * 0.3 + 0.28},
        ],
        "singer": i % 2,
    }
    for i in range(30)
]


def make_video(folder: str, seconds: int, rate: int = 25) -> str:
    video = os.path.join(folder, "song.mp4")
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color=c=gray:s={SIZE[0]}x{SIZE[1]}:d={seconds}:r={rate}"]
        + ["-c:v", "libx264", "-pix_fmt", "yuv420p", video],
        check=True,
    )
    return video


def test_storyboard_makes_two_sheets_and_expected_json() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        video = make_video(tmp, 10)
        with open(os.path.join(tmp, "karaoke.ass"), "w", encoding="utf-8") as f:
            f.write(build_ass(LINES, *SIZE, "Artist — Song"))
        out = os.path.join(tmp, "storyboard")
        os.makedirs(out)
        with open(os.path.join(out, "sheet-09.jpg"), "w") as f:
            f.write("an old sheet")
        sheets = storyboard(video, LINES, 0.0, out, extra=[])
        assert [os.path.basename(s) for s in sheets] == ["sheet-01.jpg", "sheet-02.jpg"], "24 + 6; old sheets are gone"
        for sheet in sheets:
            assert 0 < os.path.getsize(sheet) < 400 * 1024
            with open(sheet, "rb") as f:
                assert f.read(2) == b"\xff\xd8", "a JPEG"
        with open(os.path.join(out, "expected.json"), encoding="utf-8") as f:
            moments = json.load(f)["moments"]
        assert len(moments) == 30
        assert moments[25]["sheet"] == "sheet-02.jpg" and (moments[25]["row"], moments[25]["column"]) == (1, 2)
        # 1.2 + 0.4 s = 1.6: line 5 (singer 1) began at 1.5, its first word is still filling; lines 4 and 5 are on screen
        at = moments[4]
        assert at["time"] == "0:01.60" and at["filling"] == {
            "text": "Line 5",
            "colour": "orange",
            "singing": "Line",
            "words_sung": 0,
            "words": 2,
        }
        assert {"text": "Line 5", "colour": "orange"} in at["visible"]


def test_storyboard_merges_extra_moments_and_drops_near_duplicates() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        video = make_video(tmp, 5)
        lines = LINES[:2]  # first-word moments at 0.4 and 0.7
        with open(os.path.join(tmp, "karaoke.ass"), "w", encoding="utf-8") as f:
            f.write(build_ass(lines, *SIZE, "T"))
        out = os.path.join(tmp, "storyboard")
        sheets = storyboard(
            video, lines, 0.0, out, extra=[4.0, 0.5, 4.05, 99.0]
        )  # 0.5 and 4.05 are near others; 99 is past the end
        assert len(sheets) == 1
        with open(os.path.join(out, "expected.json"), encoding="utf-8") as f:
            assert [m["at"] for m in json.load(f)["moments"]] == [0.4, 0.7, 4.0]


def test_storyboard_takes_a_song_with_over_a_hundred_moments() -> None:
    # Перша дискотека, Онліфанс: one long sum of 100+ terms is past ffmpeg's expression depth ("Cannot allocate memory")
    with tempfile.TemporaryDirectory() as tmp:
        video = make_video(tmp, 30)
        lines = [{**ln, "words": [{**w, "start": w["start"] - 0.4} for w in ln["words"]]} for ln in LINES[:1]]
        with open(os.path.join(tmp, "karaoke.ass"), "w", encoding="utf-8") as f:
            f.write(build_ass(lines, *SIZE, "T"))
        out = os.path.join(tmp, "storyboard")
        sheets = storyboard(video, lines, 0.0, out, extra=[0.2 + 0.25 * i for i in range(110)])
        assert len(sheets) == 5  # 111 moments, 24 a sheet


def test_storyboard_raises_when_a_moment_has_no_frame_of_its_own() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        video = make_video(tmp, 5, rate=1)  # a frame a second: the moments at 0.4 s and 0.7 s share the one at 1 s
        with open(os.path.join(tmp, "karaoke.ass"), "w", encoding="utf-8") as f:
            f.write(build_ass(LINES[:2], *SIZE, "T"))
        with pytest.raises(RuntimeError, match="1 frames for 2 moments"):
            storyboard(video, LINES[:2], 0.0, os.path.join(tmp, "storyboard"), extra=[])


def test_storyboard_with_no_moments_clears_the_old_sheets() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        video = make_video(tmp, 2)
        out = os.path.join(tmp, "storyboard")
        os.makedirs(out)
        for name in ("sheet-01.jpg", "expected.json"):
            with open(os.path.join(out, name), "w") as f:
                f.write("old")
        assert storyboard(video, [], 0.0, out, extra=[]) == []
        assert os.listdir(out) == []


def test_storyboard_gives_a_moment_at_the_first_frame_its_own_frame() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        video = make_video(tmp, 3)
        with open(os.path.join(tmp, "karaoke.ass"), "w", encoding="utf-8") as f:
            f.write(build_ass(LINES[:2], *SIZE, "T"))  # first-word moments at 0.4 and 0.7
        out = os.path.join(tmp, "storyboard")
        storyboard(video, LINES[:2], 0.0, out, extra=[0.0])  # no-text at 0:00.00: the first frame has no previous pts
        with open(os.path.join(out, "expected.json"), encoding="utf-8") as f:
            assert [m["at"] for m in json.load(f)["moments"]] == [0.0, 0.4, 0.7]


def test_expected_names_the_word_being_sung_and_null_between_words() -> None:
    line = {
        "text": "one two",
        "words": [{"text": "one", "start": 1.0, "end": 1.5}, {"text": "two", "start": 2.0, "end": 2.5}],
    }
    pause = 0.5
    assert _expected(1.9, [line], pause, [])["filling"]["singing"] == "one"  # type: ignore[index]  # 1.0 + 0.5 <= 1.9 < 1.5 + 0.5
    assert _expected(2.2, [line], pause, [])["filling"]["singing"] is None  # type: ignore[index]  # between the words
    assert _expected(2.7, [line], pause, [])["filling"]["singing"] == "two"  # type: ignore[index]


def test_expected_is_json_with_a_numpy_pause() -> None:
    # the count-in pause comes from numpy: a sum of numpy booleans is an int64, which json cannot write
    import numpy as np

    line = {
        "text": "one two",
        "words": [{"text": "one", "start": 1.0, "end": 1.5}, {"text": "two", "start": 2.0, "end": 2.5}],
    }
    json.dumps(_expected(2.7, [line], np.float64(0.5), []))
