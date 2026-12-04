"""Checks of a voiced chapter's mp3: long silences."""

import re
import subprocess

# A silence-detection pass over up to 90 min of mp3 takes seconds; 10 minutes only catches a hung ffmpeg.
TIMEOUT = 10 * 60


def long_silences(mp3: bytes, min_seconds: float = 2.5, noise_db: int = -45) -> list[tuple[float, float]]:
    """(start, length) in seconds of each silence of the mp3 at least `min_seconds` long; one open at the end of
    the file counts to its end. Heading pauses (1.2 s) stay below it. Audio ffmpeg cannot read has none."""
    run = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            "pipe:0",
            "-af",
            f"silencedetect=noise={noise_db}dB:d={min_seconds}",
            "-f",
            "null",
            "-",
        ],
        input=mp3,
        capture_output=True,
        check=False,
        timeout=TIMEOUT,
    )
    log = run.stderr.decode("utf-8", "replace")
    starts = [float(s) for s in re.findall(r"silence_start: (-?[\d.]+)", log)]
    ends = [(float(e), float(d)) for e, d in re.findall(r"silence_end: ([\d.]+) \| silence_duration: ([\d.]+)", log)]
    found = [(max(s, 0.0), d) for s, (_, d) in zip(starts, ends, strict=False)]
    if len(starts) > len(ends):  # the last one never ended: it runs to the end of the file
        duration = re.findall(r"time=(\d+):(\d+):([\d.]+)", log)
        if duration:
            h, m, s = duration[-1]
            found.append((starts[-1], float(h) * 3600 + float(m) * 60 + float(s) - starts[-1]))
    return found
