"""Writes what a YouTube video says to transcript.txt: from subtitles made by people, or from Whisper when it has none.

YouTube's automatic subtitles are used only for a video over LONG_SECONDS: Whisper hears better and keeps the
punctuation, but on hours of audio it takes many minutes, and the summary does well without commas.

Reads a JSON job from stdin: {"id": YouTube video id, "dir": folder to work in}, or {"file": a sent recording, "dir"}:
a recording is always heard by Whisper and stays where it is.
Prints {"step": "whisper"} before listening with Whisper, {"progress": percent} while it listens, then
{"source": "subtitles" | "automatic" | "whisper"}, with "language" (what Whisper heard) for a recording.
transcript.txt has one line per ~30 seconds: «[m:ss] text».
"""

import glob
import json
import os
import sys
from typing import Any, cast

import tqdm
import yt_dlp
from pydantic import BaseModel

from dzhura_helper_bot.shared.youtube import YOUTUBE_OPTIONS

WHISPER_MODEL = "mlx-community/whisper-large-v3-turbo"
LINE_SECONDS = 30
LONG_SECONDS = 3600


class Job(BaseModel):
    id: str | None = None
    file: str | None = None
    dir: str


def stamp(seconds: float) -> str:
    """65 → «1:05», 3725 → «1:02:05»."""
    total = int(seconds)
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def json3_lines(data: dict[str, Any]) -> list[tuple[float, str]]:
    """(start in seconds, text) of each YouTube json3 subtitle event that has words."""
    lines: list[tuple[float, str]] = []
    for event in data.get("events", []):
        text = " ".join("".join(seg.get("utf8", "") for seg in event.get("segs", [])).split())
        if text:
            lines.append((event.get("tStartMs", 0) / 1000, text))
    return lines


def group_lines(lines: list[tuple[float, str]]) -> list[str]:
    """Joins the lines into «[m:ss] text» lines, a new one every LINE_SECONDS."""
    result: list[str] = []
    start: float | None = None
    words: list[str] = []
    for at, text in lines:
        if start is not None and at - start >= LINE_SECONDS:
            result.append(f"[{stamp(start)}] {' '.join(words)}")
            start, words = None, []
        if start is None:
            start = at
        words.append(text)
    if start is not None:
        result.append(f"[{stamp(start)}] {' '.join(words)}")
    return result


def choose_subtitles(language: str | None, manual: dict[str, Any]) -> str | None:
    """The subtitle track to take: one in the video's language first, then any. «en-US» matches «en», «en-GB» and the
    rest."""
    if language:
        base = language.split("-")[0]
        for lang in manual:
            if lang.split("-")[0] == base:
                return lang
    return next(iter(manual), None)


def choose_automatic(language: str | None, automatic: dict[str, Any]) -> str | None:
    """The automatic track in the video's language: «uk-orig» (what YouTube heard) first, then «uk». The other tracks
    are machine translations of it."""
    if not language:
        return None
    base = language.split("-")[0]
    return next((lang for lang in (f"{base}-orig", base) if lang in automatic), None)


class Progress(tqdm.tqdm):  # pyright: ignore[reportMissingTypeArgument]
    """Whisper's progress bar, printed as {"progress": percent} once per whole percent instead of drawn."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **{**kwargs, "disable": False, "file": open(os.devnull, "w")})  # noqa: SIM115
        self.shown = 0

    def update(self, n: float | None = 1) -> bool | None:
        result = super().update(n)
        percent = int(self.n * 100 / self.total) if self.total else 0
        if percent > self.shown:
            self.shown = percent
            print(json.dumps({"progress": percent}), flush=True)
        return result

    def close(self) -> None:
        file = self.fp
        super().close()
        file.close()


def from_subtitles(url: str, work: str) -> tuple[list[str], str] | None:
    """The transcript and where it came from («subtitles» or «automatic»), or None when Whisper has to listen."""
    with yt_dlp.YoutubeDL({**YOUTUBE_OPTIONS}) as ydl:
        meta = ydl.extract_info(url, download=False) or {}
    source = "subtitles"
    lang = choose_subtitles(meta.get("language"), meta.get("subtitles") or {})
    if not lang and (meta.get("duration") or 0) > LONG_SECONDS:
        source = "automatic"
        lang = choose_automatic(meta.get("language"), meta.get("automatic_captions") or {})
    if not lang:
        return None
    # The typeshed stub types skip_download as str; yt-dlp takes a bool.
    with yt_dlp.YoutubeDL(
        {  # pyright: ignore[reportArgumentType]
            **YOUTUBE_OPTIONS,
            "noprogress": True,
            "skip_download": True,
            "writesubtitles": source == "subtitles",
            "writeautomaticsub": source == "automatic",
            "subtitleslangs": [lang],
            "subtitlesformat": "json3",
            "outtmpl": os.path.join(work, "subtitles"),
        }
    ) as ydl:
        ydl.download([url])
    files = glob.glob(os.path.join(work, "subtitles*.json3"))
    if not files:
        return None
    with open(files[0], encoding="utf-8") as f:
        lines = group_lines(json3_lines(json.load(f)))
    return (lines, source) if lines else None


def from_whisper(url: str, work: str) -> list[str]:
    with yt_dlp.YoutubeDL(
        {
            **YOUTUBE_OPTIONS,
            "noprogress": True,
            "format": "bestaudio/best",
            "outtmpl": os.path.join(work, "audio.%(ext)s"),
        }
    ) as ydl:
        ydl.download([url])
    audio = glob.glob(os.path.join(work, "audio.*"))[0]
    try:
        return whisper_lines(audio)[0]
    finally:
        os.remove(audio)


def whisper_lines(audio: str) -> tuple[list[str], str | None]:
    """What Whisper hears in `audio` as transcript lines, and the language it heard."""
    import mlx_whisper

    tqdm.tqdm = Progress  # mlx_whisper draws its bar with tqdm.tqdm, shown only with verbose=False
    # Without the previous text as a prompt, Whisper does not get stuck repeating one phrase on long audio.
    result = mlx_whisper.transcribe(
        audio, path_or_hf_repo=WHISPER_MODEL, verbose=False, condition_on_previous_text=False
    )
    segments = cast(list[dict[str, Any]], result["segments"])
    lines = group_lines([(float(s["start"]), str(s["text"]).strip()) for s in segments if str(s["text"]).strip()])
    language = result.get("language")
    return lines, language if isinstance(language, str) else None


def write_transcript(work: str, lines: list[str]) -> None:
    with open(os.path.join(work, "transcript.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main() -> None:
    job = Job.model_validate_json(sys.stdin.read())
    work = job.dir
    os.makedirs(work, exist_ok=True)
    if job.file:
        print(json.dumps({"step": "whisper"}), flush=True)
        lines, language = whisper_lines(job.file)
        write_transcript(work, lines)
        print(json.dumps({"source": "whisper", "language": language}), flush=True)
        return
    url = f"https://www.youtube.com/watch?v={job.id}"
    found = from_subtitles(url, work)
    if found:
        lines, source = found
    else:
        print(json.dumps({"step": "whisper"}), flush=True)
        lines = from_whisper(url, work)
        source = "whisper"
    write_transcript(work, lines)
    print(json.dumps({"source": source}), flush=True)


if __name__ == "__main__":
    main()
