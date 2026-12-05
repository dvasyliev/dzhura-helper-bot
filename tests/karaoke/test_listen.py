import json
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.adlibs import add_adlibs
from dzhura_helper_bot.karaoke.listen import (
    cached,
    choose_language,
    summed,
    tidy_lines,
    tidy_words,
    voiced_windows,
    words_of,
)

SR = 100  # samples per second, small for the test


def test_voiced_windows_skip_a_silent_intro() -> None:
    samples = np.zeros(SR * 100, dtype=np.float32)
    samples[SR * 30 : SR * 90] = 0.5  # the singing starts after half a minute
    assert voiced_windows(samples, SR, SR * 30) == [SR * 30, SR * 60]


def test_voiced_windows_of_a_short_clip_is_its_start() -> None:
    assert voiced_windows(np.ones(SR * 10, dtype=np.float32), SR, SR * 30) == [0]


def test_a_loud_english_chorus_does_not_outvote_ukrainian_verses() -> None:
    # Teresa & Maria: Whisper's language per 30 s of the vocal stem; the loudest verse is sung in Ukrainian, but
    # the window Whisper is most sure of is the English chorus «With us Mama Teresa, Diva Maria».
    windows = json.loads((Path(__file__).parent / "fixtures" / "steps" / "008_teresa_language.json").read_text())
    probs = [{k: w[k] for k in ("uk", "ru", "en")} for w in windows]
    assert max(probs[2], key=probs[2].__getitem__) == "en"
    assert choose_language(summed(probs), "Teresa & Maria") == "uk"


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


def test_whisper_s_made_up_phrases_are_dropped_and_split_words_joined() -> None:
    # Teresa & Maria 1:27: over a wordless «грі-о, грі-о» Whisper wrote «Дякую за перегляд!» (the end of the videos it
    # learnt from) and split each «грі-о» into «грі» and «-о,»; the video showed them as two ad-lib lines (now: none, they are not in the lyrics).
    data = json.loads((Path(__file__).parent / "fixtures" / "steps" / "009_teresa_hallucination.json").read_text())
    words = tidy_words(data["heard"])
    texts = [w["text"] for w in words]
    assert "перегляд!" not in texts
    assert texts[:4] == ["Грі-о,", "грі-о,", "грі-о,", "грі-рі-рі!"]
    assert words[1]["start"] == 89.66 and words[1]["end"] == 90.72
    assert add_adlibs([], [tuple(data["span"])], words) == []  # «грі-о» is in no lyric line, so it is not shown


def test_made_up_lines_are_dropped_from_the_transcript() -> None:
    assert tidy_lines(["Дякую за перегляд!", "Субтитры сделал DimaTorzok", "Продолжение следует...", "Гей, гей!"]) == [
        "Гей, гей!"
    ]


def test_a_line_repeated_in_a_row_over_the_limit_is_a_whisper_loop_and_kept_once() -> None:
    loop = ["Hello, hello!"] * 273
    assert tidy_lines(["Intro line", *loop, "Last line"]) == ["Intro line", "Hello, hello!", "Last line"]


def test_a_sung_repeat_of_four_stays() -> None:
    # No Pretty Privileges ends on «And I like who I became» four times, and it is sung so
    lines = ["Had to learn", *["And I like who I became"] * 4]
    assert tidy_lines(lines) == lines
