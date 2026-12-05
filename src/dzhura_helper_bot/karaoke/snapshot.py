"""Snapshots of song stretches for the regression tests: what the models saw there, with no sound kept.

A snapshot `tests/karaoke/fixtures/songs/NNN_<song>_<case>.json` holds the stretch's lyric lines and Whisper's and the
second aligner's words; its `.npz` the alignment model's emissions (each letter's odds per 20 ms), the voice's
loudness per 5 ms, its pitch (held.pitch) and its onset strength and loudness per 10 ms (sounding.voice_frames). The tests run the real code on them, so a change is checked on what the songs gave the models.

Cut one from a song made before (its folder in data/karaoke, the stretch in seconds of the song, the next number):
    uv run python -m dzhura_helper_bot.karaoke.snapshot "IVAN LIULENOV - ІКОНА" 160 190 001_ikona_outro
"""

import argparse
import json
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.align import SAMPLE_RATE, _Clip, _load_clip
from dzhura_helper_bot.karaoke.held import pitch
from dzhura_helper_bot.karaoke.sounding import FRAME, voice_frames, voice_from

SONGS = Path("tests/karaoke/fixtures/songs")
BLOCK = SAMPLE_RATE // 200  # samples per loudness value
# The alignment model's letters, as its tokenizer numbers them (MahmoudAshraf/mms-300m-1130-forced-aligner).
LETTERS = "<blank> <pad> </s> <unk> a i e n o u t s r m k l d g h y b p w c v j z f ' q x".split(" ")


class _Letters:
    """The model's tokenizer as the aligner reads it, so a test needs no download."""

    vocab_size = len(LETTERS)
    pad_token_id = 1

    def get_vocab(self) -> dict[str, int]:
        return {t: i for i, t in enumerate(LETTERS)}


def load(path: Path) -> tuple[dict, _Clip]:
    """A snapshot's lines and words (`<path>.json`) with the voice's pitch (`pitch`) and its onsets and voiced frames
    (`voice`, a sounding.Voice), when cut with them, and the clip the aligner sees, starting at the stretch's start."""
    import torch

    data = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
    saved = np.load(path.with_suffix(".npz"))
    if "pitch" in saved:
        data["pitch"] = saved["pitch"].astype(np.float32)
    if "flux" in saved:
        data["voice"] = voice_from(saved["flux"].astype(np.float32), saved["level"].astype(np.float32))
    samples = np.repeat(saved["loud"].astype(np.float32), BLOCK)
    emissions = torch.from_numpy(saved["emissions"].astype(np.float32))
    return data, _Clip(emissions, _Letters(), float(saved["stride"]), data["aligner_language"], samples)


def cut(folder: str, start: float, end: float, name: str, *, singers: bool = False) -> None:
    """Saves the lines whose first word the song's last run placed in [start, end) and what the models gave there;
    with `singers`, also every line's voice for the singer split."""
    work = Path("data/karaoke", folder)
    lyrics = json.loads((work / "lyrics.json").read_text(encoding="utf-8"))
    aligned = [ln for ln in json.loads((work / "aligned.json").read_text(encoding="utf-8")) if not ln.get("adlib")]
    if len(lyrics) != len(aligned):
        raise SystemExit("aligned.json is not from these lyrics: remake the song first")
    listened = json.loads((work / "listen.json").read_text(encoding="utf-8"))
    marks = json.loads((work / "marks.json").read_text(encoding="utf-8")) if (work / "marks.json").exists() else {}
    clip = _load_clip(str(work / "stems" / "vocals.wav"), listened["language"])
    first, last = int(start / clip.frame), int(end / clip.frame)
    sound = clip.samples[int(start * SAMPLE_RATE) : int(end * SAMPLE_RATE)]
    sound = sound[: len(sound) // BLOCK * BLOCK].reshape(-1, BLOCK)
    flux, level = voice_frames(clip.samples)
    frames = slice(round(start / FRAME), round(end / FRAME))

    def inside(words: list[dict]) -> list[dict]:
        return [{k: w[k] for k in ("text", "start", "end")} for w in words if start <= w["start"] < end]

    data = {
        "song": folder,
        "from": start,
        "to": end,
        "language": listened["language"],
        "aligner_language": clip.language,
        "lines": [l for l, a in zip(lyrics, aligned, strict=True) if start <= a["words"][0]["start"] < end],
        "heard": inside(listened.get("words") or marks.get("heard") or []),
        "second": inside(marks.get("second", [])),
    }
    arrays = {
        "emissions": clip.emissions[first:last].cpu().numpy().astype(np.float16),
        "stride": clip.stride,
        "loud": np.sqrt((sound**2).mean(axis=1)).astype(np.float16),
        "pitch": pitch(clip.samples[int(start * SAMPLE_RATE) : int(end * SAMPLE_RATE)]).astype(np.float16),
        "flux": flux[frames].astype(np.float16),
        "level": level[frames].astype(np.float16),
    }
    if singers:
        data["voices"], arrays["voices"] = _voices(work, aligned, start, end)
    SONGS.mkdir(parents=True, exist_ok=True)
    (SONGS / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", "utf-8")
    np.savez_compressed(SONGS / f"{name}.npz", **arrays)
    print(f"{name}: {len(data['lines'])} lines, {last - first} frames")


def _voices(work: Path, aligned: list[dict], start: float, end: float) -> tuple[dict, np.ndarray]:
    """Every line of the song as the singer split sees it, with the voice model's vector of each line it compares and
    the lyrics site's text with its singer headers: the split takes the whole song. Lines outside [start, end) keep only their times and whether they are a vocalise."""
    from dzhura_helper_bot.karaoke.singers import part_text, clusterable, is_vocalization
    from dzhura_helper_bot.karaoke.voice import line_embedder

    def shown(ln: dict) -> dict:
        if start <= ln["words"][0]["start"] < end:
            return {"text": ln["text"], "words": ln["words"]}
        word = "у" if is_vocalization(ln) else "x"
        return {
            "text": word,
            "words": [{"text": word, "start": ln["words"][0]["start"], "end": ln["words"][-1]["end"]}],
        }

    found = json.loads((work / "singers.json").read_text(encoding="utf-8"))
    site = part_text(str(work), json.loads((work / "meta.json").read_text(encoding="utf-8")))
    vectors = line_embedder(str(work / "stems" / "vocals.wav"))([ln for ln in aligned if clusterable(ln)])
    voices = {"count": found["count"], "lines": [shown(ln) for ln in aligned], "site": site}
    return voices, vectors.astype(np.float16)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", help="the song's folder in data/karaoke")
    parser.add_argument("start", type=float, help="seconds of the song")
    parser.add_argument("end", type=float, help="seconds of the song")
    parser.add_argument("name", help="NNN_<song>_<case>, the next free number")
    parser.add_argument("--singers", action="store_true", help="also every line's voice, for a colour mistake")
    args = parser.parse_args()
    cut(args.folder, args.start, args.end, args.name, singers=args.singers)


if __name__ == "__main__":
    main()
