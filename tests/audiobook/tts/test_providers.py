import sys
import types
from typing import Any

import numpy as np
import pytest

from dzhura_helper_bot.audiobook.tts import holos, kokoro
from dzhura_helper_bot.audiobook.tts.cache import SentenceCache


def fake_module(monkeypatch: pytest.MonkeyPatch, name: str, **attrs: Any) -> None:
    module = types.ModuleType(name)
    for key, value in attrs.items():
        setattr(module, key, value)
    monkeypatch.setitem(sys.modules, name, module)


def capture_speak(monkeypatch: pytest.MonkeyPatch, provider: Any) -> Any:
    """Runs the provider's voice_chapter with `assemble` replaced by one that hands back its `speak`."""
    seen: dict[str, Any] = {}

    def assemble(text: str, speak: Any, rate: int) -> tuple[list[bytes], list[float]]:
        seen["speak"] = speak
        return [], []

    monkeypatch.setattr(provider, "assemble", assemble)
    return seen


def test_holos_speak_returns_text_with_audio(monkeypatch: pytest.MonkeyPatch) -> None:
    class Model:
        sample_rate = 100

        def generate(self, phonemes: str, voice: str, speed: float) -> list[float]:
            return [0.1, 0.2]

    fake_module(monkeypatch, "mlx")
    fake_module(monkeypatch, "mlx.core", set_cache_limit=lambda _: None, clear_cache=lambda: None)
    fake_module(monkeypatch, "holos_mlx", HolosTTS=Model)
    fake_module(monkeypatch, "ipa_uk", ipa=lambda text: f"ipa:{text}")
    seen = capture_speak(monkeypatch, holos)
    holos.make(SentenceCache(None))("text", "Speaker_0")
    result = seen["speak"]("Привіт. Як справи?")
    assert [text for text, _ in result] == ["Привіт.", "Як справи?"]
    assert all(isinstance(sound, np.ndarray) and sound.dtype == np.float32 for _, sound in result)


def test_kokoro_speak_returns_text_with_audio(monkeypatch: pytest.MonkeyPatch) -> None:
    class Model:
        sample_rate = 100

        def generate(self, text: str, voice: str, speed: float, lang_code: str):
            yield types.SimpleNamespace(audio=[0.1, 0.2])
            yield types.SimpleNamespace(audio=[0.3])

    fake_module(monkeypatch, "mlx_audio")
    fake_module(monkeypatch, "mlx_audio.tts")
    fake_module(monkeypatch, "mlx_audio.tts.utils", load_model=lambda _: Model())
    seen = capture_speak(monkeypatch, kokoro)
    kokoro.make(SentenceCache(None))("text", "af_heart")
    result = seen["speak"]("Hello there. How are you?")
    assert [text for text, _ in result] == ["Hello there.", "How are you?"]
    assert all(sound.shape == (3,) for _, sound in result)


def test_holos_speak_reads_the_cache_by_phonemes(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    calls: list[str] = []

    class Model:
        sample_rate = 100

        def generate(self, phonemes: str, voice: str, speed: float) -> list[float]:
            calls.append(phonemes)
            return [0.1, 0.2]

    fake_module(monkeypatch, "mlx")
    fake_module(monkeypatch, "mlx.core", set_cache_limit=lambda _: None, clear_cache=lambda: None)
    fake_module(monkeypatch, "holos_mlx", HolosTTS=Model)
    fake_module(monkeypatch, "ipa_uk", ipa=lambda text: f"ipa:{text}")
    seen = capture_speak(monkeypatch, holos)
    holos.make(SentenceCache(str(tmp_path)))("text", "Speaker_0")
    seen["speak"]("Привіт. Як справи?")
    seen["speak"]("Привіт. Інакше.")
    assert calls == ["ipa:Привіт.", "ipa:Як справи?", "ipa:Інакше."]
