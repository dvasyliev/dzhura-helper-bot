"""The voice of each lyric line as a vector: Sony's singer-identity model (contrastive-vc) on the vocals stem."""

import warnings
from collections.abc import Callable

import librosa
import numpy as np
import torch
from huggingface_hub import hf_hub_download

SR = 44100  # the model's input rate
WINDOW = 4.0  # seconds: the model was trained on short excerpts, so a line is embedded in windows and averaged
MIN_TAIL = 1.0  # seconds; a shorter last window says too little
MODEL = ("BernardoTorres/singer-identity", "contrastive-vc/model.ts")


def windows(samples: np.ndarray, sr: int, start: float, end: float, size: float = WINDOW) -> list[np.ndarray]:
    """The slice start..end cut into `size`-second windows; a tail under a second is dropped, a short slice is one window."""
    clip = samples[int(start * sr) : int(end * sr)]
    step = int(size * sr)
    parts = [clip[i : i + step] for i in range(0, len(clip), step)]
    return [p for p in parts if len(p) >= MIN_TAIL * sr] or [clip]


def line_embedder(vocals_wav: str) -> Callable[[list[dict]], np.ndarray]:
    """Loads the vocals and the model once; the function it returns gives one row per line."""
    audio, _ = librosa.load(vocals_wav, sr=SR, mono=True)
    with warnings.catch_warnings():  # the model ships only as TorchScript, whose loader warns it is deprecated
        warnings.simplefilter("ignore", FutureWarning)
        model = torch.jit.load(hf_hub_download(*MODEL)).eval()  # on the CPU, as it was tested
    step = int(WINDOW * SR)

    def embed(lines: list[dict]) -> np.ndarray:
        rows = []
        with torch.inference_mode():
            for ln in lines:
                parts = windows(audio, SR, ln["words"][0]["start"], ln["words"][-1]["end"])
                batch = np.stack([np.pad(p, (0, step - len(p))) for p in parts]).astype(np.float32)
                rows.append(model(torch.from_numpy(batch)).numpy().mean(axis=0))
        return np.array(rows)

    return embed
