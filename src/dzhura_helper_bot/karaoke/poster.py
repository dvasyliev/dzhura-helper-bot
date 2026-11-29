"""The song's landscape poster for its library card: the clip's YouTube thumbnail, flat side bars replaced by a blurred copy."""

import os
import subprocess
import sys
import tempfile

import numpy as np
import requests

from dzhura_helper_bot.karaoke.frame import content_columns, widen_filter

THUMBNAIL = "https://i.ytimg.com/vi/{id}/{name}.jpg"
NAMES = ("maxresdefault", "hqdefault")  # the largest first; not every video has it
TIMEOUT = 15  # seconds per download
FFMPEG_TIMEOUT = 60
SMALL = (320, 180)  # the copy the bars are looked for on
SIZE = "1280:720"


def read_small(path: str) -> np.ndarray:
    """The picture scaled to 320x180, as an RGB array of floats."""
    w, h = SMALL
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-frames:v", "1", "-vf", f"scale={w}:{h}"]
        + ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True,
        check=True,
        timeout=FFMPEG_TIMEOUT,
    ).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3).astype(float)


def _download(video_id: str, dest: str) -> bool:
    for name in NAMES:
        r = requests.get(THUMBNAIL.format(id=video_id, name=name), timeout=TIMEOUT)
        if r.status_code == 200:
            with open(dest, "wb") as f:
                f.write(r.content)
            return True
    return False


def _size(path: str) -> tuple[int, int]:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
        capture_output=True,
        text=True,
        check=True,
        timeout=FFMPEG_TIMEOUT,
    ).stdout
    w, h = out.strip().split(",")[:2]
    return int(w), int(h)


def make_poster(video_id: str, out: str) -> bool:
    """Writes the 1280x720 poster of the YouTube video to `out`; False, with no file, when there is no thumbnail."""
    with tempfile.TemporaryDirectory() as tmp:
        thumb = os.path.join(tmp, "thumb.jpg")
        if not _download(video_id, thumb):
            return False
        width, height = _size(thumb)
        left, end = content_columns(read_small(thumb))
        # One more column inside cut bars: JPEG blurs the bar's edge into the picture as a thin dark line.
        left, end = left + (left > 0), end - (end < SMALL[0])
        x0, x1 = round(left * width / SMALL[0]), round(end * width / SMALL[0])
        crop_w = (x1 - x0) // 2 * 2
        steps = [f"crop={crop_w}:{height}:{x0}:0", widen_filter(crop_w, height), f"scale={SIZE}"]
        part = out + ".part.jpg"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", thumb, "-vf", ",".join(s for s in steps if s)]
            + ["-frames:v", "1", "-q:v", "2", part],
            check=True,
            timeout=FFMPEG_TIMEOUT,
        )
        os.replace(part, out)
    return True


def save_poster(video_id: str, work: str) -> None:
    """poster.jpg in the song's folder, made once; a failure only costs the card its poster."""
    out = os.path.join(work, "poster.jpg")
    if os.path.exists(out):
        return
    try:
        make_poster(video_id, out)
    except (requests.RequestException, subprocess.SubprocessError, ValueError, OSError) as error:
        print(f"poster: {type(error).__name__}: {error}", file=sys.stderr)
