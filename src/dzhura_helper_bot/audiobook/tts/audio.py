"""A chapter's text into wav parts (`master` makes the mp3), whichever model speaks it: pauses, loudness over the whole track, a new file every 90 min."""

import io
import json
import math
import re
import subprocess
import wave
from collections.abc import Callable

import numpy as np

# Speeding up one chapter part (up to 90 min of mp3) takes seconds; 10 minutes only catches a hung ffmpeg.
TEMPO_TIMEOUT = 10 * 60
MAX_PART_SECONDS = 90 * 60  # 90 min of 64 kbps mp3 ≈ 43 MB, under Telegram's 50 MB
PAUSE_SENTENCES = 0.35
PAUSE_PARAGRAPH = 0.7
PAUSE_HEADING = 1.2  # after a line with no final punctuation: «Розділ I. Риба-молот»
# How long the voice rests after a sentence, by its last mark.
PAUSES = {".": 0.35, "!": 0.4, "?": 0.4, "…": 0.55, ";": 0.3}
LOUDNESS = "loudnorm=I=-18:TP=-1.5:LRA=11"

# Turns one line of text into its sentences (the text and the audio of each), in order.
Speak = Callable[[str], list[tuple[str, np.ndarray]]]


def pause_after(sentence: str) -> float:
    """The rest after a sentence: set by its last mark, closing quotes and brackets skipped."""
    stripped = sentence.rstrip(" »\"”’'›)]}")
    if stripped.endswith("..."):
        return PAUSES["…"]
    return PAUSES.get(stripped[-1:], PAUSE_SENTENCES)


def timeline(text: str, speak: Speak, rate: int) -> tuple[list[list[np.ndarray]], list[float]]:
    """The chapter's sound and pauses, cut into parts of about MAX_PART_SECONDS, and when each of its lines
    starts, in seconds from the chapter's start."""
    parts: list[list[np.ndarray]] = []
    samples: list[np.ndarray] = []
    starts: list[float] = []
    seconds = total = 0.0
    for line in text.split("\n"):
        starts.append(total)
        heading = not re.search(r"[.!?…:;»\"”)]$", line.strip())
        sentences = speak(line) if line.strip() else []
        for k, (sentence, sound) in enumerate(sentences):
            last = k == len(sentences) - 1
            pause = pause_after(sentence)
            if last:
                pause = PAUSE_HEADING if heading else max(pause, PAUSE_PARAGRAPH)
            silence = np.zeros(int(rate * pause), dtype=np.float32)
            samples += [sound, silence]
            seconds += (len(sound) + len(silence)) / rate
            total += (len(sound) + len(silence)) / rate
            if seconds >= MAX_PART_SECONDS:
                parts.append(samples)
                samples, seconds = [], 0.0
    if samples:
        parts.append(samples)
    return parts, starts


def to_wav(samples: list[np.ndarray], rate: int) -> bytes:
    """The sound as a lossless 16-bit mono wav: `master` is the only lossy (mp3) encode."""
    pcm = (np.clip(np.concatenate(samples), -1, 1) * 32767).astype(np.int16)
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return out.getvalue()


def join_wav(parts: list[bytes]) -> bytes:
    """Wav parts of one rate as one wav."""
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        for k, part in enumerate(parts):
            with wave.open(io.BytesIO(part)) as r:
                if k == 0:
                    w.setframerate(r.getframerate())
                w.writeframes(r.readframes(r.getnframes()))
    return out.getvalue()


def master(wav: bytes, tempo: float) -> bytes:
    """The wav levelled to one loudness over the whole track (ffmpeg loudnorm, two passes) and played `tempo`
    times faster, its pitch kept (atempo)."""
    first = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", "pipe:0", "-af", f"{LOUDNESS}:print_format=json", "-f", "null", "-"],
        input=wav,
        capture_output=True,
        check=True,
        timeout=TEMPO_TIMEOUT,
    ).stderr.decode("utf-8", "replace")
    m = json.loads(first[first.rindex("{") : first.rindex("}") + 1])
    rate = re.search(r"(\d+) Hz", first)
    if not math.isfinite(float(m["input_i"])):  # a silent track has nothing to level
        filters = f"atempo={tempo}" if tempo != 1 else None
    else:
        measured = (
            f"{LOUDNESS}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
            f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
        )
        filters = f"{measured},atempo={tempo}" if tempo != 1 else measured
    return subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "pipe:0"]
        + (["-filter:a", filters] if filters else [])
        + (["-ar", rate.group(1)] if rate else [])  # loudnorm resamples internally; keep the input's rate
        + ["-c:a", "libmp3lame", "-b:a", "64k", "-ac", "1", "-f", "mp3", "pipe:1"],
        input=wav,
        capture_output=True,
        check=True,
        timeout=TEMPO_TIMEOUT,
    ).stdout


def assemble(text: str, speak: Speak, rate: int) -> tuple[list[bytes], list[float]]:
    """The chapter as wav parts (see `to_wav`), in order, and when each of its lines starts (see `timeline`)."""
    parts, starts = timeline(text, speak, rate)
    return [to_wav(part, rate) for part in parts], starts
