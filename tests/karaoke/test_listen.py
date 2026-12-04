import json
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.listen import cached, choose_language, loudest_window, words_of

SR = 100  # samples per second, small for the test


def test_loudest_window_skips_a_silent_intro() -> None:
    samples = np.zeros(SR * 100, dtype=np.float32)
    samples[SR * 60 : SR * 85] = 0.5  # the singing starts after a minute
    start = loudest_window(samples, SR, SR * 30)
    assert 55 * SR <= start <= 60 * SR


def test_loudest_window_of_a_short_clip_is_its_start() -> None:
    assert loudest_window(np.ones(SR * 10, dtype=np.float32), SR, SR * 30) == 0


def test_choose_language_only_among_the_aligners_languages() -> None:
    assert choose_language({"pl": 0.6, "uk": 0.3, "en": 0.1}, "Song") == "uk"


def test_choose_language_of_a_cyrillic_title_is_uk_or_ru() -> None:
    assert choose_language({"en": 0.7, "ru": 0.1, "uk": 0.2}, "Сексуальна") == "uk"
    assert choose_language({"en": 0.7, "ru": 0.2, "uk": 0.1}, "Ода нашей любви") == "ru"


def test_choose_language_of_a_ukrainian_title_is_uk() -> None:
    assert choose_language({"ru": 0.9, "uk": 0.1}, "Дівчина з Порнхабу") == "uk"


def test_words_of_a_whisper_result() -> None:
    word = {"word": " Раз", "start": 1.004, "end": 1.6, "probability": 0.876}
    result = {"segments": [{"words": [word]}, {"text": "no words key"}]}
    assert words_of(result) == [{"text": "Раз", "start": 1.0, "end": 1.6, "probability": 0.88}]


def test_a_listen_file_without_words_is_stale(tmp_path: Path) -> None:
    (tmp_path / "listen.json").write_text(json.dumps({"language": "uk", "text": "раз", "lines": ["раз"]}), "utf-8")
    assert cached(str(tmp_path)) is None


def test_a_listen_file_with_words_is_read_back(tmp_path: Path) -> None:
    heard = {"language": "uk", "text": "раз", "lines": ["раз"], "words": [{"text": "раз", "start": 1.0, "end": 1.4}]}
    (tmp_path / "listen.json").write_text(json.dumps(heard), "utf-8")
    assert cached(str(tmp_path)) == {**heard, "words": [{**heard["words"][0], "probability": 1.0}]}  # older: sure
    assert cached(str(tmp_path / "missing")) is None
