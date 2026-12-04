"""Two independent marks for each sung word, to check ours against, and when each word's fill really runs on a video.

The marks: a second forced alignment with a Ukrainian wav2vec2 model (Cyrillic letters, no romanization, unlike the
MMS model in align.py), and Whisper's word timestamps. Both are cached in <song folder>/marks.json.
"""

import json
import math
import os
import re
import subprocess
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.listen import WHISPER_MODEL, tidy_words, words_of
from dzhura_helper_bot.karaoke.subtitles import text_width

SECOND_MODEL = "robinhad/wav2vec2-xls-r-300m-uk"
FPS, WIDTH = 10, 480  # the video is read at 10 frames a second, 480 px wide: enough for 0.5 s, cheap to decode
FILL_TIMEOUT = 10 * 60


def _letters(word: str, vocab: set[str]) -> str:
    return "".join(c for c in word.lower() if c in vocab and c not in "|' ")


def _second(vocals_wav: str, words: list[str]) -> list[dict]:
    """Each word with letters the model knows, with "i", its place in `words`."""
    import torch
    from ctc_forced_aligner import generate_emissions, get_spans, load_alignment_model, load_audio, postprocess_results
    from ctc_forced_aligner.alignment_utils import forced_align, merge_repeats

    model, tokenizer = load_alignment_model("cpu", model_path=SECOND_MODEL, dtype=torch.float32)
    ids = {k.lower(): v for k, v in tokenizer.get_vocab().items()}
    emissions, stride = generate_emissions(model, load_audio(vocals_wav, model.dtype, model.device), batch_size=4)
    ids["<star>"] = emissions.shape[1] - 1  # the column generate_emissions adds for text not in the lyrics
    kept = [(i, w, _letters(w, set(ids))) for i, w in enumerate(words)]
    kept = [(i, w, n) for i, w, n in kept if n]
    tokens = [t for _, _, n in kept for t in ("<star>", " ".join(n))]
    chunks = [t for _, w, _ in kept for t in ("<star>", w)]
    idx = [ids[c] for c in " ".join(tokens).split(" ")]
    path, scores = forced_align(
        emissions.unsqueeze(0).float().numpy(), np.asarray([idx], dtype=np.int64), blank=tokenizer.pad_token_id
    )
    names = {v: k for k, v in ids.items()}
    segments = merge_repeats(path.squeeze().tolist(), names)
    spans = get_spans(tokens, segments, names[tokenizer.pad_token_id])
    return [
        {"i": i, "text": r["text"], "start": round(r["start"], 2), "end": round(r["end"], 2)}
        for (i, _, _), r in zip(kept, postprocess_results(chunks, spans, stride, scores), strict=True)
    ]


def _heard(vocals_wav: str, language: str) -> list[dict]:
    import mlx_whisper

    result = mlx_whisper.transcribe(
        vocals_wav,
        path_or_hf_repo=WHISPER_MODEL,
        word_timestamps=True,
        condition_on_previous_text=False,
        language=language,
        verbose=None,
    )
    return words_of(result)


def heard_words(work: str) -> list[dict]:
    """Whisper's words as listen.json keeps them, in song time; none when it has none (any language, no new run)."""
    listened = Path(work, "listen.json")
    return json.loads(listened.read_text(encoding="utf-8")).get("words", []) if listened.exists() else []


def heard_marks(work: str) -> list[dict] | None:
    """Whisper's words in song time for a Ukrainian song, else None (the model is Ukrainian). They come from
    listen.json; an older one without words falls back to a second Whisper run, kept in marks.json."""
    listened = json.loads(Path(work, "listen.json").read_text(encoding="utf-8"))
    if listened["language"] != "uk":
        return None
    if "words" in listened:
        return tidy_words(listened["words"])
    cache = Path(work, "marks.json")
    old = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    if old.get("heard"):
        return tidy_words(old["heard"])
    heard = _heard(os.path.join(work, "stems", "vocals.wav"), "uk")
    cache.write_text(json.dumps({**old, "heard": heard}, ensure_ascii=False), "utf-8")
    return tidy_words(heard)


def second_marks(work: str) -> list[dict]:
    """The second aligner's words in song time. It gets the full lines, backing included, so the echoes do not pull
    the words; only the shown words (outside brackets) are returned. Ad-lib lines are left out. It is redone when the lyrics' words change."""
    lines = json.loads(Path(work, "aligned.json").read_text(encoding="utf-8"))
    lines = [ln for ln in lines if not ln.get("adlib")]  # shown from the transcript: no second mark, no new run
    every = [w for ln in lines for w in ln["words"]]
    shown = {id(w) for ln in split_backing(lines) for w in ln["words"]}  # the same word objects, backing left out
    words = [w["text"] for w in every]
    cache = Path(work, "marks.json")
    old = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    second = old["second"] if old.get("words") == words else _second(os.path.join(work, "stems", "vocals.wav"), words)
    cache.write_text(json.dumps({**old, "words": words, "second": second}, ensure_ascii=False), "utf-8")
    return [w for w in second if id(every[w["i"]]) in shown]


def marks(work: str) -> tuple[list[dict], list[dict]] | None:
    """(second aligner's words, Whisper's words) in song time for a Ukrainian song, else None."""
    heard = heard_marks(work)
    return None if heard is None else (second_marks(work), heard)


def _numbers(pattern: str, text: str) -> list[int]:
    """The integers `pattern`'s groups match in `text`; build_ass always writes them, so a miss is a broken file."""
    found = re.search(pattern, text)
    if not found:
        raise ValueError(f"no {pattern} in the subtitles")
    return [int(g) for g in found.groups()]


def _rgb(bgr: str) -> tuple[int, int, int]:
    """An ASS colour (&H00BBGGRR&, or its BBGGRR digits) as (r, g, b)."""
    digits = bgr.strip("&H")[-6:]
    return int(digits[4:6], 16), int(digits[2:4], 16), int(digits[0:2], 16)


def _boxes(ass: str) -> list[tuple[str, float, float, int, float, float, float, float, tuple[int, int, int]]]:
    """Each shown word: (text, left x, right x, baseline y, font size, when the fill should pass 10% and 90% of it,
    when its line shows, its fill colour), in the ASS's own pixels. \\kf sweeps the word with its trailing space, so 90% of the glyphs is reached earlier."""
    font = _numbers(r"Style: Lyric,[^,]*,(\d+)", ass)[0]
    style = re.search(r"Style: Lyric,[^,]*,\d+,(&H[0-9A-Fa-f]+&)", ass)
    sung = _rgb(style.group(1)) if style else (0x1E, 0x90, 0xE0)
    out = []
    for row in ass.splitlines():
        if not row.startswith("Dialogue:") or ",Lyric," not in row:
            continue
        parts = row.split(",", 9)
        h, m, s = parts[1].split(":")
        t = shown = int(h) * 3600 + int(m) * 60 + float(s)
        cx, y = _numbers(r"\\pos\((\d+),(\d+)\)", parts[9])
        fs = re.search(r"\\fs(\d+)", parts[9])
        size = int(fs.group(1)) if fs else font
        own = re.search(r"\\1c(&H[0-9A-Fa-f]+&)", parts[9])  # a second singer's colour
        colour = _rgb(own.group(1)) if own else sung
        pieces = []
        for tag, centis, text in re.findall(r"\{[^}]*?\\(kf|k)(\d+)[^}]*\}([^{]*)", parts[9]):
            if tag == "kf":
                pieces.append((text, t, int(centis) / 100))
            t += int(centis) / 100
        x = cx - text_width("".join(p[0] for p in pieces), size) / 2
        for text, start, d in pieces:
            full, glyphs = text_width(text, size), text_width(text.rstrip(), size)
            if text.strip():
                out.append(
                    (
                        text.strip(),
                        x,
                        x + glyphs,
                        y,
                        size,
                        start + d * 0.1 * glyphs / full,
                        start + d * 0.9 * glyphs / full,
                        shown,
                        colour,
                    )
                )
            x += full
    return out


def _filled(box: np.ndarray, colour: tuple[int, int, int]) -> np.ndarray:
    """The pixels of the fill colour and its anti-aliased edge: bright and saturated, with the colour's channel shape
    ((each channel - the lowest) / (highest - lowest)), whatever the edge blends it with."""
    lo, hi = box.min(axis=-1), box.max(axis=-1)
    span = (hi - lo).astype(np.float32)
    shape = (box - lo[..., None]) / np.maximum(span, 1)[..., None]
    want = np.array(colour, np.float32)
    want = (want - want.min()) / max(float(want.max() - want.min()), 1.0)
    return (hi > 150) & (span > 90) & (np.abs(shape - want).max(axis=-1) < 0.35)


def fill_times(video: str, ass: str) -> list[tuple[str, float, float | None, float | None]]:
    """(word, when its fill should start, how much later it starts and ends on the video or None if never). Read from
    the colour of the word's glyphs in the frames: the share of its line's fill colour among them passing 10% and 90%."""
    boxes = _boxes(ass)
    if not boxes:
        return []
    play_w = _numbers(r"PlayResX: (\d+)", ass)[0]
    play_h = _numbers(r"PlayResY: (\d+)", ass)[0]
    sc = WIDTH / play_w
    height = round(play_h * sc / 2) * 2
    top = max(0, int(min(y - size for _, _, _, y, size, *_ in boxes) * sc))
    bottom = min(height, int(max(y for _, _, _, y, *_ in boxes) * sc) + 1)
    raw = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            video,
            "-vf",
            f"fps={FPS},scale={WIDTH}:{height},crop={WIDTH}:{bottom - top}:0:{top}",
        ]
        + ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True,
        check=True,
        timeout=FILL_TIMEOUT,
    ).stdout
    frames = np.frombuffer(raw, np.uint8).reshape(-1, bottom - top, WIDTH, 3)
    out = []
    for text, x0, x1, y, size, at10, at90, shown, colour in boxes:
        i0 = max(0, int((at10 - 1) * FPS), math.ceil(shown * FPS))  # the line before may have filled this spot
        rows = slice(int((y - size * 0.75) * sc) - top, int((y - size * 0.1) * sc) - top)
        box = frames[i0 : int((at90 + 2) * FPS), rows, int(x0 * sc) : int(x1 * sc) + 1].astype(np.int16)
        r, g, b = box[..., 0], box[..., 1], box[..., 2]
        sung = _filled(box, colour)
        white = (r > 170) & (g > 170) & (b > 170)
        share = sung.sum(axis=(1, 2)) / np.maximum((sung | white).sum(axis=(1, 2)), 1)

        def passes(level: float, want: float) -> float | None:
            hits = np.nonzero(share >= level)[0]
            return None if not len(hits) else (i0 + hits[0]) / FPS - want

        out.append((text, at10, passes(0.1, at10), passes(0.9, at90)))
    return out
