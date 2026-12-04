"""Mistakes found in real songs, checked on snapshots of what the models saw there (karaoke/snapshot.py)."""

from pathlib import Path

import numpy as np
import pytest

from dzhura_helper_bot.karaoke import align as align_module
from dzhura_helper_bot.karaoke.agree import hums_on_words, in_doubt, move_agreed, snap_lines
from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.lyrics import Line
from dzhura_helper_bot.karaoke.singers import TOGETHER, assign
from dzhura_helper_bot.karaoke.snapshot import load

SONGS = Path(__file__).parent / "fixtures" / "songs"


def moved(lines: list[dict], by: float) -> list[dict]:
    return [
        {
            **ln,
            "words": [{**w, "start": round(w["start"] + by, 3), "end": round(w["end"] + by, 3)} for w in ln["words"]],
        }
        for ln in lines
    ]


def placed(name: str, monkeypatch: pytest.MonkeyPatch) -> tuple[dict, list[dict]]:
    """The snapshot and its lines as `align` and the timing round place them, in seconds of the song. The checks that
    keep or drop a round's result (they need the sound) are left out."""
    data, clip = load(SONGS / name)
    start = data["from"]
    monkeypatch.setattr(align_module, "_load_clip", lambda _wav, _language: clip)
    lines: list[Line] = [
        {"text": ln["text"], "lrc_start": None if ln["lrc_start"] is None else ln["lrc_start"] - start}
        for ln in data["lines"]
    ]
    aligned = moved(align_module.align("vocals.wav", lines, data["language"]), start)
    snapped = snap_lines(aligned, data["heard"])
    if in_doubt(split_backing(snapped), data["heard"]):
        return data, move_agreed(snapped, data["second"], data["heard"])
    return data, snapped


def starts(lines: list[dict], text: str) -> list[float]:
    return [ln["words"][0]["start"] for ln in split_backing(lines) if ln["text"] == text]


def test_ikona_outro_lights_each_line_where_it_is_sung(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 2:45-3:05: Whisper hears «Просто знайомі» a slot after where the aligner put it, behind an unheard
    # «У-у-у-у»; the lines ran one slot early and «У» was lit over the words
    data, lines = placed("001_ikona_outro", monkeypatch)

    assert starts(lines, "Просто знайомі") == pytest.approx([168.71, 173.35, 183.28], abs=0.3)
    assert hums_on_words(split_backing(lines), data["heard"]) == []


def test_komety_lights_a_merged_letter_with_its_word(monkeypatch: pytest.MonkeyPatch) -> None:
    # Комети 1:43: «З землі» is sung as one «ззе-млі»; the model heard no «з» and lit it 1.7 s early, right after
    # the long «Комети» before it
    _, lines = placed("002_komety_z_zemli", monkeypatch)
    z, earth = next(ln for ln in lines if ln["text"].startswith("З землі"))["words"][:2]

    assert earth["start"] - z["start"] < 0.3
    assert z["start"] == pytest.approx(104.8, abs=0.3)


@pytest.mark.xfail(strict=True, reason="known, not fixed: «Комети» sung in three parts fills until the next line")
def test_komety_fills_a_word_sung_in_parts_until_its_last_part(monkeypatch: pytest.MonkeyPatch) -> None:
    # Комети 1:27: «ко-ме-ти» is sung in three parts over 4.5 s; Whisper and the second aligner hear it end at
    # 91.7, but it fills until the next line at 93.8
    _, lines = placed("003_komety_ko_me_ty", monkeypatch)
    (word,) = next(ln for ln in lines if ln["text"] == "Комети")["words"]

    assert word["end"] == pytest.approx(91.7, abs=0.5)


def test_ikona_shows_a_line_without_its_bracketed_echo(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 1:58: «Я Адам (Я Адам)»: the echo in brackets is the backing, not shown as the lead's words
    _, lines = placed("004_ikona_ya_adam", monkeypatch)
    shown = {ln["text"]: ln["words"][0]["start"] for ln in split_backing(lines)}

    assert shown["Я Адам"] == pytest.approx(118.9, abs=0.3)
    assert [t for t in shown if "(" in t] == []


def test_z_yakoho_poverkhu_neba_fills_lines_two_singers_sing_together_in_green() -> None:
    # З якого ти поверху неба 2:14-3:04: Jerry Heil and YARMAK sing these lines together; the last one is hers alone
    voices = load(SONGS / "005_z_yakoho_poverkhu_neba_together")[0]["voices"]
    vectors = np.load(SONGS / "005_z_yakoho_poverkhu_neba_together.npz")["voices"].astype(np.float32)
    singers = assign(voices["lines"], lambda _lines: vectors, voices["count"])
    sung = {
        ln["words"][0]["start"]: s
        for ln, s in zip(voices["lines"], singers, strict=True)
        if 130 <= ln["words"][0]["start"]
    }

    assert [start for start, s in sung.items() if s == TOGETHER] == [
        start for start in sung if 134 <= start < 135 or 149 <= start < 184
    ]
    assert sung[max(sung)] != TOGETHER
