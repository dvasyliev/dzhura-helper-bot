import json
from pathlib import Path

import numpy as np
import pytest

from dzhura_helper_bot.karaoke import align as align_module
from dzhura_helper_bot.karaoke.align import (
    FAST,
    SAMPLE_RATE,
    _Clip,
    _full_pass,
    join_unheard_letters,
    lead,
    spread,
    spread_crammed,
)
from dzhura_helper_bot.karaoke.lyrics import Line

FIXTURES = Path(__file__).parent / "fixtures"
HOP = SAMPLE_RATE // 20


def song_end(name: str) -> tuple[dict, np.ndarray]:
    """A song's last seconds as saved from its vocal stem: the lines and whether someone sings in each 1/20 s, from the
    song's start (sung all through before the saved window)."""
    data = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
    tail = np.array([c == "1" for c in data["voiced"]])
    return data, np.concatenate([np.ones(round(data["voiced_from"] * 20), dtype=bool), tail])


def last_voiced(voiced: np.ndarray) -> float:
    return float(np.flatnonzero(voiced)[-1]) / 20


class _Aligner(_Clip):
    """The aligner's habit on a song's silent tail: the word it cannot place goes to the very end of the frames it is
    given (Смарагдове небо: «назад» at 186.74-186.84 of a 186.83 s clip)."""

    def words_in(self, text: str, first: int, last: int, star: str) -> list[dict] | None:
        if last - first < 2 * len(text.split()):  # as the real one: a window this short does not fit the text
            return None
        *words, final = text.split()
        end = last * self.frame
        return [*spread(words, first * self.frame, end - 0.1), {"text": final, "start": end - 0.1, "end": end}]


def test_full_pass_leaves_no_word_in_the_silence_after_the_song() -> None:
    data, voiced = song_end("smarahdove_ending.json")
    samples = np.repeat(np.where(voiced, 0.5, 0.0), HOP).astype(np.float32)
    clip = _Aligner(np.zeros((round(data["song_end"] / 0.02), 1)), None, 20, "ukr", samples)

    aligned = _full_pass(clip, data["lines"])

    assert max(w["start"] for line in aligned for w in line["words"]) <= last_voiced(voiced)


def test_full_pass_falls_back_to_the_whole_clip_when_the_voice_heard_ends_too_early() -> None:
    voiced = np.zeros(200, dtype=bool)
    voiced[:2] = True  # a quiet outro: the voice is heard for 0.1 s, too short for the words
    samples = np.repeat(np.where(voiced, 0.5, 0.0), HOP).astype(np.float32)
    clip = _Aligner(np.zeros((500, 1)), None, 20, "ukr", samples)
    lines: list[Line] = [{"text": "раз два три чотири п'ять", "lrc_start": None}] * 2

    aligned = _full_pass(clip, lines)

    assert [len(line["words"]) for line in aligned] == [5, 5]


class _Replay(_Clip):
    """The real aligner's answers on a song, recorded: the words it gave for each text it was asked to place; None for
    a text it was not asked about."""

    replies: dict[str, list[dict]]

    def words_in(self, text: str, first: int, last: int, star: str) -> list[dict] | None:
        return self.replies.get(text)


def replayed(name: str, monkeypatch: pytest.MonkeyPatch) -> tuple[dict, list[dict]]:
    """A stretch of a song as saved from its vocal stem (dB per 1/20 s) with the aligner's recorded answers, aligned
    by `align`."""
    data = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
    loud = np.concatenate([np.zeros(round(data["db_from"] * 20)), 10 ** (np.array(data["db"]) / 20)])
    samples = np.repeat(loud, HOP).astype(np.float32)
    clip = _Replay(np.zeros((len(loud) * 50 // 20, 1)), None, 20, "ukr", samples)
    clip.replies = data["replies"]
    monkeypatch.setattr(align_module, "_load_clip", lambda _wav, _language: clip)
    return data, align_module.align("vocals.wav", data["lines"], "uk")


def late_or_early(data: dict, lines: list[dict]) -> dict[str, float]:
    """Each line the fixture knows the singing of, with how far its first word is from it, when over 0.3 s."""
    starts = {line["text"]: line["words"][0]["start"] for line in lines}
    return {
        text: round(starts[text] - sung, 2) for text, sung in data["sung"].items() if abs(starts[text] - sung) > 0.3
    }


def test_align_puts_a_line_the_model_did_not_hear_on_its_voice(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 0:33: «Зі сльозами змішав» is sung at 28.35-29.95 under a loud beat the model hears nothing in; the aligner
    # puts it at 30.18, on the quiet before «Окей», 1.8 s after its LRC time
    data, lines = replayed("tekhno_0033.json", monkeypatch)

    assert late_or_early(data, lines) == {}


def test_align_lays_an_echo_after_the_words_it_repeats(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 2:00-2:15: «Яблуко (Яблуко)», the echo in brackets sung too softly for the model; aligned as written, the
    # lines slid early, up to «Заблукав» on the voice of «Яблуко»
    data, lines = replayed("ikona_echo.json", monkeypatch)

    assert late_or_early(data, lines) == {}


def test_align_keeps_the_echo_words_on_screen_in_order(monkeypatch: pytest.MonkeyPatch) -> None:
    _, lines = replayed("ikona_echo.json", monkeypatch)

    for line in lines:
        assert [w["text"] for w in line["words"]] == line["text"].split()
    words = [w for line in lines for w in line["words"]]
    assert all(a["start"] < b["start"] for a, b in zip(words, words[1:], strict=False))


def test_align_leaves_out_bracketed_backing_the_model_does_not_hear(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 2:15-2:36: «Просто знай (Її голою. В голову)», backing in brackets too soft for the model; aligned as
    # written, «Просто знай» came 1.1 s late and «Вона ікона» too
    data, lines = replayed("ikona_backing.json", monkeypatch)

    assert late_or_early(data, lines) == {}


def pace(line: dict) -> float:
    return len(line["words"]) / (line["words"][-1]["end"] - line["words"][0]["start"])


def test_spread_crammed_lays_a_crammed_run_over_the_voice_between_its_neighbours() -> None:
    data, voiced = song_end("ikona_outro.json")  # backing parts sung over the lead: 5 lines in 0.7-0.9 s each

    lines = [lead(line) for line in spread_crammed(data["lines"], voiced)]

    words = [w for line in lines for w in line["words"]]
    assert max(w["start"] for w in words) <= last_voiced(voiced)
    assert max(pace(line) for line in lines if len(line["words"]) > 2) <= FAST
    assert all(a["end"] <= b["start"] for a, b in zip(words, words[1:], strict=False))
    assert lines[:2] == [lead(line) for line in data["lines"][:2]]  # the lines sung at their pace stay where they are


def test_spread_crammed_leaves_a_run_the_voice_has_no_room_for() -> None:
    voiced = np.zeros(200, dtype=bool)
    voiced[100:110] = True  # half a second of voice for ten words
    texts = ["раз", "два", "три", "чотири", "п'ять"]
    lines = [{"text": " ".join(texts), "words": spread(texts, 5.0, 5.2)}] * 2

    assert spread_crammed(lines, voiced) == lines


def test_spread_crammed_gives_each_short_word_its_own_frame() -> None:
    voiced = np.zeros(200, dtype=bool)
    voiced[100:110] = True  # room for three words at FAST: a one-letter word's share is under one frame
    texts = ["я", "в", "розмовляючи"]
    lines = [{"text": " ".join(texts), "words": spread(texts, 5.0, 5.1)}]

    starts = [w["start"] for w in spread_crammed(lines, voiced)[0]["words"]]

    assert all(a < b for a, b in zip(starts, starts[1:], strict=False))


def test_spread_crammed_lays_a_line_by_its_own_words_not_its_bracketed_backing() -> None:
    data, voiced = song_end("ikona_outro_backing.json")  # «Просто знайомі (Що ми просто знайомі)»: Whisper hears
    # «просто» at 183.18; laid in turn with its backing, the lead went to 184.25

    lines = spread_crammed(data["lines"], voiced)

    assert lines[-1]["words"][0]["start"] < 183.18 + 0.5
    assert [w["text"] for w in lines[-1]["words"]] == lines[-1]["text"].split()


def test_join_unheard_letters_lights_an_unheard_letter_with_the_word_after_it() -> None:
    # Комети 1:43: «З землі» is sung as one «ззе-млі»; the model, hearing no «з» of its own (score -7.03), put it at
    # 103.12, right after «Комети», so it lit 1.7 s before «землі» at 104.86
    lines = [
        {
            "text": "З землі тікаєш в космос",
            "words": [
                {"text": "З", "start": 103.12, "end": 103.22, "score": -7.03},
                {"text": "землі", "start": 104.86, "end": 105.01, "score": -0.03},
                {"text": "тікаєш", "start": 105.08, "end": 105.43, "score": -0.2},
                {"text": "в", "start": 105.48, "end": 105.58, "score": -0.1},  # heard: stays
                {"text": "космос", "start": 105.54, "end": 105.94, "score": -0.04},
            ],
        }
    ]

    words = join_unheard_letters(lines)[0]["words"]

    assert (words[0]["start"], words[0]["end"]) == (104.76, 104.86)
    assert words[1:] == lines[0]["words"][1:]


def test_join_unheard_letters_leaves_a_letter_that_ends_its_line() -> None:
    lines = [
        {
            "text": "Іди з",
            "words": [
                {"text": "Іди", "start": 1.0, "end": 1.4, "score": -0.1},
                {"text": "з", "start": 1.5, "end": 1.6, "score": -5.0},
            ],
        }
    ]

    assert join_unheard_letters(lines) == lines
