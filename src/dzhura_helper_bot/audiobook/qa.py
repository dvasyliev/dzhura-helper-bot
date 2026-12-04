"""Checks of a voiced chapter's mp3: long silences, and a sample of lines heard back with Whisper against the text."""

import difflib
import os
import random
import re
import subprocess
import sys
import tempfile
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass

# A silence-detection pass over up to 90 min of mp3 takes seconds; 10 minutes only catches a hung ffmpeg.
TIMEOUT = 10 * 60
THRESHOLD = 0.6  # a line heard back at less than this share of its words is reported
SAMPLES = 5  # lines checked per job
MIN_CHARS = 40  # shorter lines are mostly headings; Whisper's guess at them proves nothing
MAX_SECONDS = 30  # Whisper reads a 30 s window; a longer line would be cut


@dataclass
class Voiced:
    """A voiced chapter: its mp3 files, the lines of its text, when each starts and the length, in seconds of the first file."""

    index: int
    name: str
    files: list[str]
    lines: list[str]
    starts: list[float]
    total: float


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


def duration(path: str) -> float:
    """Length of an audio file in seconds; 0 when ffprobe cannot read it."""
    try:
        run = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
            capture_output=True,
            check=False,
            timeout=TIMEOUT,
        )
        return float(run.stdout.decode().strip())
    except (ValueError, OSError, subprocess.SubprocessError):
        return 0.0


def words(text: str) -> list[str]:
    """Lowercase words of the text, stress marks dropped; only letters, digits and apostrophes stay in them."""
    plain = unicodedata.normalize("NFC", text.replace("\u0301", "")).lower()
    return re.findall(r"[^\W_]+(?:['’ʼ][^\W_]+)*", plain)


def agreement(expected: str, heard: str) -> float:
    """How alike two texts are by their words, 0 to 1."""
    return difflib.SequenceMatcher(None, words(expected), words(heard)).ratio()


def sample_lines(text: str, starts: list[float], total: float, count: int, seed: int) -> list[tuple[int, float, float]]:
    """Up to `count` (line index, start, end) of lines to listen to, in order: lines of MIN_CHARS or more that last
    at most MAX_SECONDS. The same seed gives the same lines."""
    lines = text.split("\n")
    ends = [*starts[1:], total]
    fit = [
        (i, start, end)
        for i, (line, start, end) in enumerate(zip(lines, starts, ends, strict=False))
        if len(line.strip()) >= MIN_CHARS and end - start <= MAX_SECONDS
    ]
    return sorted(random.Random(seed).sample(fit, min(count, len(fit))))


def transcribe(mp3_path: str, start: float, end: float, language: str) -> str:
    """What Whisper hears in seconds start..end of the mp3. Loads the model on first use."""
    import mlx_whisper

    from dzhura_helper_bot.karaoke.listen import WHISPER_MODEL

    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "line.wav")
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-ss",
                str(start),
                "-to",
                str(end),
                "-i",
                mp3_path,
                "-ar",
                "16000",
                "-ac",
                "1",
                wav,
            ],
            check=True,
            timeout=TIMEOUT,
        )
        result = mlx_whisper.transcribe(
            wav, path_or_hf_repo=WHISPER_MODEL, language=language, condition_on_previous_text=False
        )
    return str(result["text"]).strip()


def shares(counts: int, parts: int) -> list[int]:
    """`counts` split over `parts` as evenly as possible, the first parts taking the extra."""
    return [counts // parts + (k < counts % parts) for k in range(parts)]


def check(
    chapters: list[Voiced],
    count: int,
    language: str,
    transcribe: Callable[[str, float, float, str], str] = transcribe,
) -> list[dict]:
    """Listens to `count` lines spread over the single-file chapters and returns those heard below THRESHOLD:
    {"chapter", "line" (1-based), "expected", "heard", "score"}."""
    single = [c for c in chapters if len(c.files) == 1]
    if not single:
        return []
    if len(single) > count:  # fewer lines than chapters: one line in each of `count` chapters spread over the book
        single = [single[k * len(single) // count] for k in range(count)]
    found = []
    for chapter, share in zip(single, shares(count, len(single)), strict=True):
        text = "\n".join(chapter.lines)
        for i, start, end in sample_lines(text, chapter.starts, chapter.total, share, chapter.index):
            try:
                heard = transcribe(chapter.files[0], start, end, language)
            except Exception as error:  # noqa: BLE001 -- one line Whisper cannot hear must not drop the other samples
                print(f"Listening to line {i + 1} of «{chapter.name}» failed: {error}", file=sys.stderr)
                continue
            score = agreement(chapter.lines[i], heard)
            if score < THRESHOLD:
                found.append(
                    {
                        "chapter": chapter.index,
                        "line": i + 1,
                        "expected": chapter.lines[i],
                        "heard": heard,
                        "score": round(score, 2),
                    }
                )
    return found
