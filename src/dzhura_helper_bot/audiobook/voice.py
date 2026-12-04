"""Voices chapters of a book with the chosen voice's provider: holos (HolosTTS, Ukrainian) or kokoro (Kokoro, English).

Reads a JSON job from stdin («tempo», optional, speeds the audio up: 1.15 is 15% faster; «one_file»: true keeps
a long chapter in one file; «book», «author», «cover» (an image path), optional, are written into the mp3 as ID3
tags together with each chapter's «title»; a job without «book» leaves the files untagged):
  {"provider": "holos", "language": "uk", "voice": "Speaker_0", "text_dir": "...", "audio_dir": "...", "dictionary": "...", "report": "... or null",
   "chapters": [{"index": 0, "name": "001 Розділ I. Риба-молот", "text": "..."}, ...]}
Each chapter's text is saved to <text_dir>/<name>.txt unless that file is already there: a Ukrainian one
prepared (uk/prepare.py: stresses, numbers and abbreviations as words), an English one as written,
then voiced into <audio_dir>/<name>.mp3, or «<name> (1).mp3», «(2)»… when it is too long for one
Telegram file. Texts are prepared in a second process while the voice is generated.
Prints JSON lines: {"chapter": index, "files": [...], "starts": [...]} per chapter in order («starts»: when each
line of its text starts, in seconds of the sped-up audio from the chapter's start; «silences», only when there are
any: [file index, start, length] of each silence of 2.5 s or more, in seconds of that file);
with «check»: true, after the last chapter a {"mismatch": chapter, "line": n, "expected", "heard", "score"} for each of 5
sampled lines Whisper hears differently from the text (single-file chapters only); {"report": path, "words": n}
once all texts are prepared; {"chapter": index, "error": "..."} and stops if a chapter fails twice.
Usage: echo '{"provider": "holos", "language": "uk", "voice": "Speaker_0", "text_dir": "/tmp/t", "audio_dir": "/tmp/a", "dictionary": "/tmp/d.txt", "report": null,
  "chapters": [{"index": 0, "name": "001 Тест", "text": "Привіт."}]}' | uv run python -m dzhura_helper_bot.audiobook.voice
"""

import json
import os
import subprocess
import sys
import warnings
from collections.abc import Callable
from concurrent.futures import Future, ProcessPoolExecutor
from pathlib import Path
from typing import Literal

from pydantic import BaseModel
from tenacity import retry, stop_after_attempt

warnings.filterwarnings("ignore")

from dzhura_helper_bot.audiobook.qa import SAMPLES, Voiced, check, duration, long_silences  # noqa: E402
from dzhura_helper_bot.audiobook.tts import holos, kokoro  # noqa: E402
from dzhura_helper_bot.audiobook.tts.audio import master  # noqa: E402
from dzhura_helper_bot.audiobook.tts.cache import SentenceCache  # noqa: E402
from dzhura_helper_bot.audiobook.tts.tags import tag  # noqa: E402
from dzhura_helper_bot.audiobook.uk.prepare import apply_dictionary, load_stress, prepare_file, write_report  # noqa: E402


class Chapter(BaseModel):
    index: int
    name: str
    text: str
    title: str | None = None


class Job(BaseModel):
    provider: Literal["holos", "kokoro"]
    language: Literal["uk", "en"]
    voice: str
    text_dir: str
    audio_dir: str
    dictionary: str
    report: str | None = None
    chapters: list[Chapter]
    tempo: float = 1.0
    one_file: bool = False
    cache_dir: str | None = None
    book: str | None = None
    author: str | None = None
    cover: str | None = None
    check: bool = False


PREPARE_THREADS = "2"
PROVIDERS = {"holos": holos.make, "kokoro": kokoro.make}


def keep_text(text: str, path: str, _dictionary: str) -> str:
    """An English chapter is voiced as written; saved so it can be edited before /regen."""
    if not os.path.exists(path):
        with open(f"{path}.part", "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(f"{path}.part", path)
    return path


# How a chapter's text is saved, by the book's language.
PREPARE = {"uk": prepare_file, "en": keep_text}


def save(parts: list[bytes], audio_dir: str, name: str) -> list[str]:
    """Writes under temporary names, then renames the first file last: if «<name>.mp3» or
    «<name> (1).mp3» exists, the whole chapter is complete."""
    files = (
        [f"{audio_dir}/{name}.mp3"]
        if len(parts) == 1
        else [f"{audio_dir}/{name} ({k + 1}).mp3" for k in range(len(parts))]
    )
    for file, data in zip(files, parts, strict=True):
        with open(f"{file}.part", "wb") as f:
            f.write(data)
    for file in reversed(files):
        os.replace(f"{file}.part", file)
    return files


def read_cover(path: str | None) -> bytes | None:
    """The cover image's bytes, None when there is none or it cannot be read (the files are then tagged without a picture)."""
    try:
        return Path(path).read_bytes() if path else None
    except OSError:
        return None


def tag_parts(parts: list[bytes], chapter: Chapter, job: Job, cover: bytes | None) -> list[bytes]:
    """ID3 tags on each file, titled as Telegram titles it («001. Title», « (2)» on a later file of a long chapter);
    without a book (a summary) the files stay untagged."""
    if not job.book:
        return parts
    title = f"{chapter.index + 1:03d}. {chapter.title or chapter.name}"
    return [
        tag(
            p,
            title=title if k == 0 else f"{title} ({k + 1})",
            track=chapter.index + 1,
            album=job.book,
            artist=job.author,
            cover=cover,
        )
        for k, p in enumerate(parts)
    ]


def silences_of(mp3: bytes) -> list[tuple[float, float]]:
    """The mp3's long silences; a failing check (no ffmpeg, a timeout) finds none: it must not stop the voicing."""
    try:
        return long_silences(mp3)
    except (OSError, subprocess.SubprocessError):
        return []


def emit(**fields) -> None:
    print(json.dumps(fields, ensure_ascii=False), flush=True)


@retry(stop=stop_after_attempt(2), reraise=True)
def voice_one(
    chapter: Chapter,
    text: Future[str],
    job: Job,
    voice_chapter: Callable[[str, str], tuple[list[bytes], list[float]]],
    cover: bytes | None = None,
) -> tuple[list[str], list[float], list[list[float]], Voiced]:
    """One chapter's voicing step; tried twice, the dictionary re-read each time (it may be edited meanwhile)."""
    prepared = Path(text.result()).read_text(encoding="utf-8")
    if job.language == "uk":
        prepared = apply_dictionary(prepared, load_stress(job.dictionary))
    parts, starts = voice_chapter(prepared, job.voice)
    if job.one_file and len(parts) > 1:
        # mp3 frames join as they are; the master pass below re-encodes them into one clean file.
        parts = [b"".join(parts)]
    parts = tag_parts([master(p, job.tempo) for p in parts], chapter, job, cover)
    silences = [[k, round(start, 1), round(length, 1)] for k, p in enumerate(parts) for start, length in silences_of(p)]
    files = save(parts, job.audio_dir, chapter.name)
    starts = [round(s / job.tempo, 2) for s in starts]
    total = duration(files[0]) if len(files) == 1 and job.check else 0.0
    return files, starts, silences, Voiced(chapter.index, chapter.name, files, prepared.split("\n"), starts, total)


def check_samples(voiced: list[Voiced], job: Job) -> None:
    """Listens to a few voiced lines once the whole job is done, so the voicing itself is not slowed; prints a
    {"mismatch": chapter, "line": n, "expected": ..., "heard": ..., "score": ...} for each one that differs from the text."""
    import mlx.core as mx

    mx.clear_cache()  # Whisper gets the memory the voice model held
    for found in check(voiced, SAMPLES, job.language):
        emit(mismatch=found.pop("chapter"), **found)


def main() -> None:
    job = Job.model_validate_json(sys.stdin.read())
    os.makedirs(job.text_dir, exist_ok=True)
    os.makedirs(job.audio_dir, exist_ok=True)
    cover = read_cover(job.cover)
    cache = SentenceCache(job.cache_dir)
    voice_chapter = PROVIDERS[job.provider](cache)

    # The stress model in the text process would take every core; two keep it ahead of the voice and the Mac usable.
    os.environ["OMP_NUM_THREADS"] = PREPARE_THREADS
    with ProcessPoolExecutor(1) as pool:
        texts = [
            pool.submit(PREPARE[job.language], c.text, f"{job.text_dir}/{c.name}.txt", job.dictionary)
            for c in job.chapters
        ]
        reported = False
        voiced: list[Voiced] = []
        for chapter, text in zip(job.chapters, texts, strict=True):
            try:
                files, starts, silences, done = voice_one(chapter, text, job, voice_chapter, cover)
            except Exception as error:  # noqa: BLE001 -- any voicing step may fail; retried once, then reported to the bot
                emit(chapter=chapter.index, error=str(error) or type(error).__name__)
                pool.shutdown(cancel_futures=True)  # do not wait for the texts of later chapters
                return
            voiced.append(done)
            emit(chapter=chapter.index, files=files, starts=starts, **({"silences": silences} if silences else {}))
            if job.report and not reported and all(t.done() for t in texts):
                emit(report=job.report, words=write_report(job.text_dir, job.report, job.dictionary))
                reported = True
        cache.prune()
        if job.check:
            try:
                check_samples(voiced, job)
            except Exception as error:  # noqa: BLE001 -- the sample check is a bonus; a failure must not make a voiced book look failed
                print(f"Checking the voiced audio failed: {error}", file=sys.stderr)


if __name__ == "__main__":
    main()
