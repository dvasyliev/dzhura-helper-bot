import os
import subprocess

import numpy as np
import responses

from dzhura_helper_bot.karaoke.poster import THUMBNAIL, make_poster, read_small

BAR = (60, 40, 45)


def thumbnail_with_bars(path: str) -> None:
    """A YouTube art-track thumbnail: a square picture between flat side bars, 1280x720."""
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=720x720",
            "-vf",
            "pad=1280:720:280:0:color=0x3c282d",
            "-frames:v",
            "1",
            "-q:v",
            "2",
            path,
        ],
        check=True,
    )


def size(path: str) -> str:
    return subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


@responses.activate
def test_poster_replaces_the_bars_with_a_blurred_copy(tmp_path) -> None:
    thumb = str(tmp_path / "thumb.jpg")
    thumbnail_with_bars(thumb)
    responses.get(THUMBNAIL.format(id="abc", name="maxresdefault"), body=open(thumb, "rb").read())
    out = str(tmp_path / "poster.jpg")
    assert make_poster("abc", out)
    assert size(out) == "1280,720"
    edge = read_small(out)[:, 2]
    assert np.abs(edge - BAR).max() > 30, "the side is the blurred picture, not the bar"


@responses.activate
def test_poster_falls_back_to_the_smaller_thumbnail(tmp_path) -> None:
    thumb = str(tmp_path / "thumb.jpg")
    thumbnail_with_bars(thumb)
    responses.get(THUMBNAIL.format(id="abc", name="maxresdefault"), status=404)
    responses.get(THUMBNAIL.format(id="abc", name="hqdefault"), body=open(thumb, "rb").read())
    assert make_poster("abc", str(tmp_path / "poster.jpg"))


@responses.activate
def test_no_thumbnail_no_poster(tmp_path) -> None:
    responses.get(THUMBNAIL.format(id="abc", name="maxresdefault"), status=404)
    responses.get(THUMBNAIL.format(id="abc", name="hqdefault"), status=404)
    out = tmp_path / "poster.jpg"
    assert not make_poster("abc", str(out))
    assert not os.path.exists(out)
