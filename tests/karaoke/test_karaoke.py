import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import pytest
import requests
import responses

from dzhura_helper_bot.karaoke import lyrics
from dzhura_helper_bot.karaoke import render as render_module
from dzhura_helper_bot.karaoke.align import (
    _Clip,
    _realign_run,
    hold_lone_words,
    silent_runs,
    spread,
    trim_to_voice,
    untangle,
    voiced_regions,
    voiced_span,
)
from dzhura_helper_bot.karaoke import karaoke as karaoke_module
from dzhura_helper_bot.karaoke import singers as singers_module
from dzhura_helper_bot.karaoke.choose import FAILED
from dzhura_helper_bot.karaoke.karaoke import find_lyrics, matching_lyrics, own_lines, place_words
from dzhura_helper_bot.karaoke.countin import count_in, delay
from dzhura_helper_bot.karaoke.fetch import find_song, outputs, song_name, video_name
from dzhura_helper_bot.karaoke.backing import Mix
from dzhura_helper_bot.karaoke.lyrics import (
    closeness,
    coverage,
    drop_unheard_edges,
    same_artist,
    Line,
    match_score,
    own_lyrics,
    parse_lrc,
    parse_plain,
    pick,
    search,
    split_title,
    text_language,
    too_short,
)
from dzhura_helper_bot.karaoke.frame import widen_filter
from dzhura_helper_bot.karaoke.render import render
from dzhura_helper_bot.karaoke.subtitles import build_ass, ts


def w(text: str, start: float, end: float) -> dict:
    return {"text": text, "start": start, "end": end}


song = [
    {"text": "Раз два", "words": [w("Раз", 14.5, 15.0), w("два", 15.2, 15.9)]},
    {"text": "Три", "words": [w("Три", 16.5, 17.0)]},
    {"text": "Після паузи", "words": [w("Після", 30.0, 30.5), w("паузи", 30.6, 31.0)]},
]
ass = build_ass(song, 1280, 720, "Artist — Song")


def make_clip(file: str, size: str = "320x180", color: str = "black") -> None:
    """A 1 s clip of one colour (black, 320x180 by default) with silent sound."""
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"color=c={color}:s={size}:d=1",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=d=1",
            "-shortest",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            file,
        ],
        check=True,
    )


shugar = {"artist": "Шугар", "track": "Німесил", "title": ""}


def test_parse_lyrics() -> None:
    assert [l["text"] for l in parse_lrc("[00:14.33] Забудь все\n[00:20.65] Сльози\n[02:40.54]\n")] == [
        "Забудь все",
        "Сльози",
    ]
    assert parse_lrc("[01:02.55] З ним")[0]["lrc_start"] == 62.55
    assert parse_lrc("[01:24.97] \n[01:28.36] Your skin\n") == [{"text": "Your skin", "lrc_start": 88.36}], (
        "an empty line must not swallow the next"
    )
    assert [l["text"] for l in parse_plain("[Приспів]\n1. Раз два\n\n[Chorus]\nТри чотири\n")] == [
        "Раз два",
        "Три чотири",
    ]
    assert parse_plain("Раз два")[0]["lrc_start"] is None
    assert parse_lrc("[00:10.00][01:20.00] Знову\n[00:15.00] Раз\n") == [
        {"text": "Знову", "lrc_start": 10.0},
        {"text": "Раз", "lrc_start": 15.0},
        {"text": "Знову", "lrc_start": 80.0},
    ], "a line with several stamps repeats at each, in time order"
    assert [
        l["text"] for l in parse_plain("Приспів:\n(Приспів)\nКуплет 2:\nChorus\n[Verse 1]\nПриспів мого серця\n")
    ] == ["Приспів мого серця"], "section labels are not sung"


def test_text_language() -> None:
    assert text_language("Її запах на речах") == "uk"
    assert text_language("Ты мой ёжик") == "ru"
    assert text_language("Hello darkness my old friend") == "en"


def test_split_title() -> None:
    assert split_title("VOLODYMYR DANTES – Саша (Official Video)") == ("VOLODYMYR DANTES", "Саша")
    assert split_title("Artist - Song | Премьера клипа 2021") == ("Artist", "Song")
    assert split_title("Просто назва") is None


def test_pick() -> None:
    uk = {"syncedLyrics": "[00:01.00] Її запах", "plainLyrics": "Її запах", "duration": 161.0}
    ru = {"syncedLyrics": "[00:01.00] Её запах ты", "plainLyrics": "Её запах ты ёж", "duration": 161.0}
    assert pick([ru, uk], "uk", 162.0) is uk
    assert pick([uk], "uk", 175.0) is None, "duration off by more than 10 s"


def test_match_score() -> None:
    assert match_score("забудь все що було саша", "забудь все що було саша") == 1.0
    assert match_score("забудь все що було саша", "hello world") == 0.0


def test_drop_unheard_edges() -> None:
    """Комети: mychords opens with a taxi dialogue and ends with two more spoken lines the recording does not have."""
    data = json.loads(
        (Path(__file__).parent / "fixtures" / "steps" / "005_komety_dialogue.json").read_text(encoding="utf-8")
    )
    lines: list[Line] = [{"text": t, "lrc_start": None} for t in data["lines"]]
    kept = [ln["text"] for ln in drop_unheard_edges(lines, data["heard"])]
    assert kept == data["lines"][7:42]
    assert drop_unheard_edges(lines[7:42], data["heard"]) == lines[7:42], "heard edges stay"
    assert drop_unheard_edges(lines[:7], data["heard"]) == lines[:7], "nothing heard at all: keep the text"


def test_too_short_for_the_song() -> None:
    heard = "ой що це коється ой зацвела шовковиця серце не заспокоїться рана ніяк не загоїться " * 3
    assert too_short("Ой, йо-йо-йой\nОй, йо-йо-йой", heard)  # a stub of a song on LRCLIB
    assert not too_short(heard, heard)
    assert not too_short("раз два три", "")  # Whisper heard nothing: nothing to compare with


def test_build_ass() -> None:
    assert ts(62.555) == "0:01:02.56" and ts(-1) == "0:00:00.00"
    assert sum(",Countdown," in l and "\\clip(" in l for l in ass.splitlines()) == 2, (
        "two countdown bars: before the first line and after the 13 s pause"
    )
    assert "Artist\\NSong" in ass, "title card: the first countdown starts at 6.5 s"
    assert "\\kf50}Раз" in ass and "\\k20}" in ass, "word fill and the gap between words"
    assert "\\move(" in ass, "marker before «Раз два»"
    tall = build_ass([{"text": "Раз", "words": [w("Раз", 10, 11)]}], 404, 720, "T")
    assert "Style: Lyric,Arial,36," in tall, "a vertical clip is sized by its width"
    assert "Style: Lyric,Arial,64," in ass, "landscape 720p keeps 64 px"


def test_build_ass_title_card() -> None:
    early = build_ass([{"text": "Одразу", "words": [w("Одразу", 0.8, 1.5)]}], 1280, 720, "Назва")
    events = early.split("[Events]")[1]
    assert "Dialogue: 1,0:00:00.00" in events, "countdown clamped at 0"
    assert "Назва" not in events, "no title card when singing starts at once"

    wide = build_ass([{"text": "дуже " * 30, "words": [w("дуже " * 30, 10, 20)]}], 1280, 720, "T")
    assert "\\fs" in wide.split("[Events]")[1], "a line wider than the frame is shrunk"
    intro = build_ass([{"text": "Раз", "words": [w("Раз", 6.0, 6.5)]}], 1280, 720, "Artist — Song")
    assert "Artist\\NSong" in intro.split("[Events]")[1], "a 6 s intro still has room for the title card"


def test_song_name() -> None:
    assert (
        song_name({"artist": "Coldplay", "track": "Yellow", "title": "Coldplay - Yellow (Official Video)"})
        == "Coldplay - Yellow"
    )
    assert song_name({"artist": None, "track": None, "title": "AC/DC: Live?"}) == "AC_DC_ Live_", (
        "no artist: the video title, file-safe"
    )
    assert song_name({"artist": ".38 Special", "track": "Hold On", "title": ""}) == "38 Special - Hold On", (
        "no hidden folders"
    )


def test_find_song() -> None:
    with tempfile.TemporaryDirectory() as data:
        os.makedirs(f"{data}/Coldplay - Yellow")
        with open(f"{data}/Coldplay - Yellow/meta.json", "w") as f:
            json.dump({"id": "yKNxeF4KMsY"}, f)
        assert find_song(data, "yKNxeF4KMsY") == f"{data}/Coldplay - Yellow", (
            "a fetched clip is found by its YouTube id"
        )
        assert find_song(data, "other") is None


def test_render(monkeypatch: pytest.MonkeyPatch) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        song = os.path.join(tmp, "Guns N' Roses - Sweet Child O' Mine")
        os.makedirs(song)
        make_clip(os.path.join(song, "clip.mp4"))
        with open(os.path.join(song, "karaoke.ass"), "w") as f:
            f.write(build_ass([{"text": "Раз", "words": [w("Раз", 0.2, 0.8)]}], 320, 180, "T"))
        ((out, full),) = render(os.path.join(song, "karaoke.ass"), [("clip", os.path.join(song, "out.mp4"))], 1)
        assert os.path.getsize(out) > 0, "an apostrophe in the song's folder must not break ffmpeg"
        assert out == full, "a video within Telegram's limit is also the full-quality one"
        monkeypatch.setattr(render_module, "LIMIT", 1)
        ((out, full),) = render(
            os.path.join(song, "karaoke.ass"), [("clip", os.path.join(song, "big.mp4"))], 1e-6
        )  # a tiny duration keeps the refit bitrate positive
        assert out != full and os.path.exists(out) and os.path.exists(full), (
            "an oversized video keeps its full-quality copy for YouTube"
        )
        assert full.endswith("big (HQ).mp4"), full
        seen: list[bool] = []
        run = render_module.subprocess.run

        def watch(*args: object, **kwargs: object) -> object:
            seen.append(os.path.exists(out))
            return run(*args, **kwargs)  # pyright: ignore[reportCallIssue, reportArgumentType]

        monkeypatch.setattr(render_module.subprocess, "run", watch)
        render(os.path.join(song, "karaoke.ass"), [("clip", out)], 1e-6)
        assert seen and all(seen), "a re-render keeps the old video in place until the new one is ready"


def test_render_encodes_the_picture_once_for_both_versions(monkeypatch: pytest.MonkeyPatch) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        make_clip(os.path.join(tmp, "clip.mp4"))
        music = os.path.join(tmp, "music.wav")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", music], check=True)
        with open(os.path.join(tmp, "karaoke.ass"), "w") as f:
            f.write(build_ass([{"text": "Раз", "words": [w("Раз", 0.2, 0.8)]}], 320, 180, "T"))
        encodes: list[list[str]] = []
        run = render_module.subprocess.run

        def watch(cmd: list[str], *args: object, **kwargs: object) -> object:
            if "libx264" in cmd:
                encodes.append(cmd)
            return run(cmd, *args, **kwargs)  # pyright: ignore[reportCallIssue, reportArgumentType]

        monkeypatch.setattr(render_module.subprocess, "run", watch)
        made = render(
            os.path.join(tmp, "karaoke.ass"),
            [(music, os.path.join(tmp, "music.mp4")), ("clip", os.path.join(tmp, "vocals.mp4"))],
            1,
        )
        assert len(encodes) == 1, "the two versions differ only in sound"
        assert [out for out, _ in made] == [os.path.join(tmp, "music.mp4"), os.path.join(tmp, "vocals.mp4")]
        assert all(os.path.getsize(out) > 0 for out, _ in made)
        assert sorted(os.listdir(tmp)) == ["clip.mp4", "karaoke.ass", "music.mp4", "music.wav", "vocals.mp4"], (
            "no picture-only files left behind"
        )


def test_render_widens_a_square_clip() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        make_clip(os.path.join(tmp, "clip.mp4"), "180x180")
        with open(os.path.join(tmp, "karaoke.ass"), "w") as f:
            f.write(build_ass([{"text": "Раз", "words": [w("Раз", 0.2, 0.8)]}], 320, 180, "T"))
        ((out, _),) = render(
            os.path.join(tmp, "karaoke.ass"), [("clip", os.path.join(tmp, "out.mp4"))], 1, widen=widen_filter(180, 180)
        )
        size = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v",
                "-show_entries",
                "stream=width,height",
                "-of",
                "csv=p=0",
                out,
            ],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        assert size == "320,180"


def test_render_dims_the_clip_by_half() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        make_clip(os.path.join(tmp, "clip.mp4"), color="white")
        with open(os.path.join(tmp, "karaoke.ass"), "w") as f:
            f.write(build_ass([{"text": "Раз", "words": [w("Раз", 0.9, 1.0)]}], 320, 180, "T"))
        ((out, _),) = render(os.path.join(tmp, "karaoke.ass"), [("clip", os.path.join(tmp, "out.mp4"))], 1)
        frame = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
            capture_output=True,
            check=True,
        ).stdout
        assert 110 < np.frombuffer(frame, np.uint8).mean() < 145, "white under a 50 % black veil is mid grey"


def test_own_lyrics() -> None:
    with tempfile.TemporaryDirectory() as song:
        assert own_lyrics(song, None) is None
        assert own_lyrics(song, "Раз\nДва") == "Раз\nДва"
        assert own_lyrics(song, None) == "Раз\nДва", "the owner's lyrics are reused for the other audio"


@responses.activate
def test_search_returns_results() -> None:
    results = [{"trackName": "Song", "duration": 200, "plainLyrics": "la la"}]
    responses.get(lyrics.LRCLIB, json=results)
    assert search("Artist", "Song") == results
    url = responses.calls[0].request.url or ""
    assert "track_name=Song" in url
    assert "artist_name=Artist" in url


@responses.activate
def test_search_server_error_is_unreachable() -> None:
    responses.get(lyrics.LRCLIB, status=500)
    assert search("Artist", "Song") is None


@responses.activate
def test_search_rate_limit_is_unreachable() -> None:
    responses.get(lyrics.LRCLIB, status=429)
    assert search("Artist", "Song") is None


@responses.activate
def test_search_client_error_counts_as_no_lyrics() -> None:
    responses.get(lyrics.LRCLIB, status=404)
    assert search("Artist", "Song") == []


@responses.activate
def test_search_unreachable_is_told_apart() -> None:
    responses.get(lyrics.LRCLIB, body=requests.ConnectionError("down"))
    assert search("Artist", "Song") is None


@responses.activate
def test_search_timeout_is_unreachable() -> None:
    responses.get(lyrics.LRCLIB, body=requests.Timeout("slow"))
    assert search("Artist", "Song") is None


@responses.activate
def test_find_lyrics_unreachable() -> None:
    responses.get(lyrics.LRCLIB, status=503)
    meta = {"artist": "A", "track": "T", "title": "A - T", "duration": 100.0}
    assert find_lyrics(meta, "uk") == "unreachable"


@responses.activate
def test_find_lyrics_not_found() -> None:
    responses.get(lyrics.LRCLIB, json=[])
    meta = {"artist": "A", "track": "T", "title": "A - T", "duration": 100.0}
    assert find_lyrics(meta, "uk") is None


@responses.activate
def test_find_lyrics_by_the_first_of_the_credited_artists() -> None:
    first = {"track_name": "Радіомережі", "artist_name": "O.Torvald"}
    found = {"plainLyrics": "Радіо", "syncedLyrics": "[00:01.00] Радіо", "duration": 196.0}
    responses.get(lyrics.LRCLIB, match=[responses.matchers.query_param_matcher(first)], json=[found])
    responses.get(lyrics.LRCLIB, json=[])
    meta = {"artist": "O.Torvald, Е.Галич, Д.Мизюк", "track": "Радіомережі", "title": "Радіомережі", "duration": 196.0}
    assert find_lyrics(meta, "uk") == found


@responses.activate
def test_find_lyrics_in_another_language_when_whisper_misheard_it() -> None:
    uk = {"plainLyrics": "Стала моя дівчина", "syncedLyrics": "[00:01.00] Стала моя дівчина", "duration": 166.0}
    responses.get(lyrics.LRCLIB, json=[uk])
    meta = {"artist": "A", "track": "T", "title": "A - T", "duration": 166.0}
    assert find_lyrics(meta, "ru") == uk


@responses.activate
def test_find_lyrics_by_the_song_alone_when_the_artist_is_written_another_way() -> None:
    other = {
        "artistName": "Denis RiDer",
        "trackName": "Атата",
        "plainLyrics": "Атата",
        "syncedLyrics": "[00:01.00] Атата",
        "duration": 179.0,
    }
    theirs = {
        "artistName": "VovaZiLvova",
        "trackName": "Атата - Ренебе",
        "plainLyrics": "Атата",
        "syncedLyrics": "[00:01.00] Атата",
        "duration": 175.0,
    }
    responses.get(lyrics.LRCLIB, match=[responses.matchers.query_param_matcher({"q": "Атата"})], json=[other, theirs])
    responses.get(lyrics.LRCLIB, json=[])
    meta = {
        "artist": "Vova Zi Lvova",
        "track": "Атата",
        "title": "Vova Zi Lvova ft. Іван Дорн - Атата",
        "duration": 177.0,
    }
    assert find_lyrics(meta, "uk") == theirs


@responses.activate
def test_find_lyrics_by_the_song_name_without_what_youtube_added_to_it() -> None:
    found = {
        "artistName": "Т9",
        "trackName": "Ода нашей любви",
        "plainLyrics": "Ода",
        "syncedLyrics": "[00:01.00] Ода",
        "duration": 240.0,
    }
    responses.get(lyrics.LRCLIB, match=[responses.matchers.query_param_matcher({"q": "Ода нашей любви"})], json=[found])
    responses.get(lyrics.LRCLIB, json=[])
    meta = {
        "artist": "T9",
        "track": "Ода нашей любви  оригинальная версия - пианино",
        "title": "T9 - Ода нашей любви (вдох-выдох) оригинальная версия - пианино (HD)",
        "duration": 245.0,
    }
    assert find_lyrics(meta, "ru") == found


HEARD = "комети я ти наше майбутнє суцільна чорна діра"
KOMETY = "Комети. Я — ти.\nНаше майбутнє — суцільна чорна діра."
KOMETY_META = {"artist": "DAMNITSKYI", "track": "Комети", "title": "DAMNITSKYI - КОМЕТИ", "duration": 200.0}


def not_called(*_: object) -> None:
    raise AssertionError("not expected to be called")


@pytest.fixture(autouse=True)
def no_pisni_nor_genius(monkeypatch: pytest.MonkeyPatch) -> None:
    """pisni.in.ua and Genius have none of the test songs, unless a test says otherwise."""
    monkeypatch.setattr(karaoke_module.pisni, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(karaoke_module.genius, "find_lyrics", lambda *_: None)


@pytest.fixture(autouse=True)
def no_claude(monkeypatch: pytest.MonkeyPatch) -> None:
    """No test starts a real claude; a test that needs an answer patches ask_claude itself."""
    monkeypatch.setattr(karaoke_module, "ask_claude", lambda *_: None)


def test_matching_lyrics_from_mychords_when_lrclib_has_none(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = []
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: "unreachable")
    monkeypatch.setattr(
        karaoke_module.mychords, "find_lyrics", lambda names, title: asked.append((names, title)) or KOMETY
    )
    found = matching_lyrics(KOMETY_META, "ru", HEARD)
    assert found is not None
    lines, language, source = found
    assert source == "mychords, variant 1"
    assert [ln["text"] for ln in lines] == ["Комети. Я — ти.", "Наше майбутнє — суцільна чорна діра."]
    assert language == "uk", "the lyrics' language outranks Whisper's guess"
    assert asked == [(["DAMNITSKYI"], "Комети")]


def test_matching_lyrics_from_mychords_when_lrclib_has_another_song(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        karaoke_module, "find_lyrics", lambda *_: {"plainLyrics": "Зовсім інші слова", "syncedLyrics": ""}
    )
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: KOMETY)
    assert matching_lyrics(KOMETY_META, "uk", HEARD) is not None


def test_matching_lyrics_a_tie_goes_to_the_site_first_in_sites(monkeypatch: pytest.MonkeyPatch) -> None:
    synced = "[00:01.00] Комети. Я — ти.\n[00:04.00] Наше майбутнє — суцільна чорна діра."
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: {"plainLyrics": KOMETY, "syncedLyrics": synced})
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: KOMETY)
    found = matching_lyrics(KOMETY_META, "uk", HEARD)
    assert found is not None
    lines, _, source = found
    assert lines[0]["lrc_start"] == 1.0
    assert source == "lrclib synced"


def test_matching_lyrics_takes_the_text_that_covers_most_of_what_was_heard(monkeypatch: pytest.MonkeyPatch) -> None:
    heard = "комети я ти наше майбутнє суцільна чорна діра ти не лякайся мала це просто така гра"
    whole = f"{KOMETY}\nТи не лякайся, мала - це просто така гра"
    monkeypatch.setattr(karaoke_module.pisni, "find_lyrics", lambda *_: KOMETY)
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: whole)
    found = matching_lyrics(KOMETY_META, "uk", heard)
    assert found is not None
    lines, _, source = found
    assert source == "mychords, variant 1", "pisni.in.ua is first, but lacks a line that was heard"
    assert len(lines) == 3


def test_matching_lyrics_repeats_whisper_dropped_do_not_count_against_a_text(monkeypatch: pytest.MonkeyPatch) -> None:
    repeats = "Комети. Я — ти.\nКомети. Я — ти.\nНаше майбутнє — суцільна чорна діра."
    monkeypatch.setattr(karaoke_module.pisni, "find_lyrics", lambda *_: repeats)
    monkeypatch.setattr(karaoke_module.genius, "find_lyrics", lambda *_: KOMETY)
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: KOMETY)
    found = matching_lyrics(KOMETY_META, "uk", HEARD)
    assert found is not None
    lines, _, source = found
    assert source == "pisni.in.ua, variant 1"
    assert len(lines) == 3


def test_matching_lyrics_judges_every_source_by_its_own_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    singers = "бвгджзклмнпрстфхцчшщ"
    labels = "\n".join(f"[Куплет 1, Співак{c}]:" for c in singers)  # words the singer never sings
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: f"{labels}\n{KOMETY}")
    assert matching_lyrics(KOMETY_META, "uk", HEARD) is not None


MIDDLE = "Комети. Я — ти.\nПро щось зовсім інше тут\nНаше майбутнє — суцільна чорна діра."


def _two_sources(monkeypatch: pytest.MonkeyPatch, second: str) -> None:
    monkeypatch.setattr(karaoke_module.pisni, "find_lyrics", lambda *_: KOMETY)
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: second)


def test_matching_lyrics_claude_picks_a_rival(monkeypatch: pytest.MonkeyPatch) -> None:
    _two_sources(monkeypatch, MIDDLE)
    asked = []
    monkeypatch.setattr(karaoke_module, "ask_claude", lambda heard, texts: asked.append(texts) or 1)
    found = matching_lyrics(KOMETY_META, "uk", HEARD)
    assert found is not None and found[2] == "mychords, variant 1"
    assert len(asked) == 1 and len(asked[0]) == 2


def test_matching_lyrics_claude_none_keeps_the_coverage_winner(monkeypatch: pytest.MonkeyPatch) -> None:
    _two_sources(monkeypatch, MIDDLE)
    found = matching_lyrics(KOMETY_META, "uk", HEARD)
    assert found is not None and found[2] == "pisni.in.ua, variant 1"


def _count_asks(monkeypatch: pytest.MonkeyPatch) -> list:
    asked: list = []
    monkeypatch.setattr(karaoke_module, "ask_claude", lambda heard, texts: asked.append(texts) or 1)
    return asked


def test_matching_lyrics_variants_of_one_source_are_not_rivals(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(
        karaoke_module.mychords, "find_lyrics", lambda *_: "Комети. Я — ти. x2\nНаше майбутнє — суцільна чорна діра."
    )
    asked = _count_asks(monkeypatch)
    assert matching_lyrics(KOMETY_META, "uk", "комети я ти наше майбутнє суцільна чорна діра") is not None
    assert asked == []


def test_matching_lyrics_a_rival_far_behind_is_not_asked_about(monkeypatch: pytest.MonkeyPatch) -> None:
    _two_sources(monkeypatch, "Комети. Я — ти.")
    asked = _count_asks(monkeypatch)
    heard = "комети я ти наше майбутнє суцільна чорна діра ти не лякайся мала це просто така гра ще слова"
    matching_lyrics(KOMETY_META, "uk", heard)
    assert asked == []


def test_matching_lyrics_the_same_text_is_not_asked_about(monkeypatch: pytest.MonkeyPatch) -> None:
    _two_sources(monkeypatch, KOMETY)
    asked = _count_asks(monkeypatch)
    matching_lyrics(KOMETY_META, "uk", HEARD)
    assert asked == []


def test_matching_lyrics_the_answer_is_cached_in_the_work_folder(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _two_sources(monkeypatch, MIDDLE)
    asked = _count_asks(monkeypatch)
    first = matching_lyrics(KOMETY_META, "uk", HEARD, str(tmp_path))
    second = matching_lyrics(KOMETY_META, "uk", HEARD, str(tmp_path))
    assert len(asked) == 1
    assert first is not None and second is not None and first[2] == second[2] == "mychords, variant 1"
    assert (tmp_path / "lyrics-choice.json").exists()


def test_matching_lyrics_a_rival_site_is_offered_by_its_best_variant(monkeypatch: pytest.MonkeyPatch) -> None:
    tail = "Наше майбутнє — суцільна чорна діра\nТи не лякайся мала це просто така гра\nЩе кілька слів про любов і про весну"
    heard = "комети я ти комети я ти наше майбутнє суцільна чорна діра ти не лякайся мала це просто така гра"
    heard += " ще кілька слів про любов і про весну"
    whole = f"Комети. Я — ти.\nКомети. Я — ти.\nХор співає тут щось своє\n{tail}"
    other = f"Комети. Я — ти. x2\nІнший хор співає зовсім інакше тут і там а потім ще раз\n{tail}"
    _two_sources(monkeypatch, other)  # mychords: variant 1 reads the repeat once, variant 2 twice (the better one)
    monkeypatch.setattr(karaoke_module.pisni, "find_lyrics", lambda *_: whole)
    asked = _count_asks(monkeypatch)
    matching_lyrics(KOMETY_META, "uk", heard)
    assert len(asked) == 1 and asked[0][1].count("Комети. Я — ти.") == 2


def test_matching_lyrics_a_corrupt_choice_file_is_asked_again(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    _two_sources(monkeypatch, MIDDLE)
    asked = _count_asks(monkeypatch)
    (tmp_path / "lyrics-choice.json").write_text("{not json", encoding="utf-8")
    found = matching_lyrics(KOMETY_META, "uk", HEARD, str(tmp_path))
    assert found is not None and found[2] == "mychords, variant 1" and len(asked) == 1


def test_matching_lyrics_a_failed_call_is_not_cached_but_a_real_null_is(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _two_sources(monkeypatch, MIDDLE)
    answers = [FAILED, None, 1]
    asked: list = []
    monkeypatch.setattr(karaoke_module, "ask_claude", lambda *_: asked.append(1) or answers[len(asked) - 1])
    kept = matching_lyrics(KOMETY_META, "uk", HEARD, str(tmp_path))
    assert kept is not None and kept[2] == "pisni.in.ua, variant 1"
    assert not (tmp_path / "lyrics-choice.json").exists()
    matching_lyrics(KOMETY_META, "uk", HEARD, str(tmp_path))  # asks again, gets a real null
    matching_lyrics(KOMETY_META, "uk", HEARD, str(tmp_path))  # the null is cached
    assert len(asked) == 2


def test_coverage_ignores_what_was_not_heard() -> None:
    heard = "раз два три"
    assert coverage(parse_plain("Раз\nДва\nРаз\nДва\nТри"), heard) == coverage(parse_plain("Раз\nДва\nТри"), heard) == 1
    assert coverage(parse_plain("Раз\nТри"), heard) == pytest.approx(2 / 3)


def test_closeness_prefers_written_out_repeats() -> None:
    heard = "раз два раз два три"
    assert closeness(parse_plain("Раз\nДва\nРаз\nДва\nТри"), heard) > closeness(parse_plain("Раз\nДва\nТри"), heard)


def test_matching_lyrics_expands_a_marker_the_singer_repeats(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(
        karaoke_module.mychords,
        "find_lyrics",
        lambda *_: "Комети. Я — ти. x2\nНаше майбутнє — суцільна чорна діра.",
    )
    heard = "комети я ти комети я ти наше майбутнє суцільна чорна діра"
    found = matching_lyrics(KOMETY_META, "uk", heard)
    assert found is not None
    lines, _, source = found
    assert [ln["text"] for ln in lines][:2] == ["Комети. Я — ти.", "Комети. Я — ти."]
    assert source == "mychords, variant 2"


def test_own_lines_take_the_variant_closest_to_what_was_heard() -> None:
    text = "Комети. Я — ти. x2\nНаше майбутнє — суцільна чорна діра."
    lines, source = own_lines(text, "комети я ти комети я ти наше майбутнє суцільна чорна діра")
    assert len(lines) == 3
    assert source == "own, variant 2"
    lines, source = own_lines(text, HEARD)
    assert len(lines) == 2
    assert source == "own, variant 1"


def test_matching_lyrics_none_when_no_site_has_what_was_heard(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(karaoke_module, "find_lyrics", lambda *_: None)
    monkeypatch.setattr(karaoke_module.mychords, "find_lyrics", lambda *_: "Зовсім інша пісня про щось своє")
    assert matching_lyrics(KOMETY_META, "uk", HEARD) is None


def test_same_artist_across_spelling_and_alphabet() -> None:
    assert same_artist("VovaZiLvova", ["Vova Zi Lvova ft. Іван Дорн"])
    assert same_artist("Иван Дорн", ["Vova Zi Lvova ft. Ivan Dorn"])
    assert same_artist("Вова зі Львова", ["Vova Zi Lvova"])
    assert not same_artist("Denis RiDer", ["Vova Zi Lvova ft. Іван Дорн"])


def test_video_name() -> None:
    assert video_name(shugar, vocals=False) == "Шугар - Німесил (Karaoke)", "English labels for every language"
    assert video_name(shugar, vocals=True) == "Шугар - Німесил (Vocals)"
    assert (
        video_name({"artist": "Coldplay", "track": "Yellow", "title": ""}, vocals=False)
        == "Coldplay - Yellow (Karaoke)"
    )


def test_outputs() -> None:
    assert outputs(shugar, ["music", "vocals"]) == [
        ("Шугар - Німесил (Karaoke)", False),
        ("Шугар - Німесил (Vocals)", True),
    ], "two versions, in the order asked"
    assert outputs(shugar, ["vocals"]) == [("Шугар - Німесил (Vocals)", True)]


def test_count_in_ass() -> None:
    counted = build_ass(
        [{"text": "Одразу", "words": [w("Одразу", 3.0, 3.5)]}], 1280, 720, "Назва", count_in=[0.1, 0.6, 1.1, 1.6]
    )
    digits = [l for l in counted.splitlines() if ",Digit," in l]
    assert [l[-1] for l in digits] == ["4", "3", "2", "1"], "a count-in shows 4-3-2-1"
    assert digits[0].startswith("Dialogue: 3,0:00:00.10,0:00:00.60,"), "each digit on its beat, one beat long"
    assert "Dialogue: 1,0:00:00.10" in counted, "the bar starts with the first digit"
    assert "Style: Digit,Arial,150," in counted, "big digits"
    assert "Dialogue: 2,0:00:00.10,0:00:02.85,Countdown" in counted, "the fill starts with the bar"
    lyric = next(l for l in counted.splitlines() if ",Lyric," in l)
    assert lyric.startswith("Dialogue: 2,0:00:01.50,"), "the lyrics wait for «1», or come early enough for the marker"
    assert ",Marker," in counted, "the first line has its marker"


def test_countdown_digits() -> None:
    def digits(ass_text: str) -> list[str]:
        return [l.split(",")[1] + " " + l[-1] for l in ass_text.splitlines() if ",Digit," in l]

    long = build_ass([{"text": "Раз", "words": [w("Раз", 10.0, 10.5)]}], 1280, 720, "T")
    assert digits(long) == ["0:00:05.85 4", "0:00:06.85 3", "0:00:07.85 2", "0:00:08.85 1"], (
        "4-3-2-1 over the bar's last 4 s"
    )
    short = build_ass([{"text": "Раз", "words": [w("Раз", 2.0, 2.5)]}], 1280, 720, "T")
    assert [d[-1] for d in digits(short)] == ["4", "3", "2", "1"], "a short bar still shows every digit"
    assert digits(short)[0].startswith("0:00:00.50"), "squeezed into the 1.35 s bar"


def test_delay() -> None:
    assert delay([{"text": "Раз", "words": [w("Раз", 0.5, 1.0)]}], 2.0) == [
        {"text": "Раз", "words": [w("Раз", 2.5, 3.0)]}
    ]


def test_delay_moves_the_backing_with_the_words() -> None:
    (line,) = delay([{"text": "Раз", "words": [w("Раз", 0.5, 1.0)], "backing": [w("(Раз)", 1.0, 1.5)]}], 2.0)
    assert line["backing"] == [w("(Раз)", 3.0, 3.5)]


def test_delay_moves_the_syllables_with_the_word() -> None:
    (line,) = delay([{"text": "Тема", "words": [{**w("Тема", 0.5, 1.0), "syllables": [0.5, 0.75]}]}], 2.0)
    assert line["words"][0]["syllables"] == [2.5, 2.75]


def test_count_in_clicks() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        clicks = os.path.join(tmp, "clicks.wav")  # a click every 0.5 s (120 BPM), the first at 0.2 s
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=f=1000:d=0.03,apad=whole_dur=0.5",
                "-af",
                "adelay=200,aloop=loop=40:size=22050",
                "-ar",
                "44100",
                "-t",
                "20",
                clicks,
            ],
            check=True,
        )
        pause, beats = count_in(clicks)
        assert abs(pause - 2.0) < 0.1, pause
        assert len(beats) == 4 and abs(beats[1] - beats[0] - 0.5) < 0.05, beats
        assert abs(beats[0] - 0.2) < 0.1, "on the clicks' grid"
        assert beats[-1] + 0.3 < pause, "every click before the song starts"


def test_render_pause() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        song = os.path.join(tmp, "s")
        os.makedirs(song)
        make_clip(os.path.join(song, "clip.mp4"))
        with open(os.path.join(song, "karaoke.ass"), "w") as f:
            f.write(build_ass([{"text": "Раз", "words": [w("Раз", 0.7, 1.2)]}], 320, 180, "T"))
        ((out, _),) = render(
            os.path.join(song, "karaoke.ass"), [("clip", os.path.join(song, "out.mp4"))], 1.5, count_in=(0.5, [0.1])
        )
        length = lambda kind: float(
            subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    kind,
                    "-show_entries",
                    "stream=duration",
                    "-of",
                    "csv=p=0",
                    out,
                ],  # noqa: E731
                capture_output=True,
                text=True,
                check=True,
            ).stdout
        )
        assert abs(length("v") - 1.5) < 0.1 and abs(length("a") - 1.5) < 0.1, (
            "the pause lengthens both picture and sound"
        )

        def loudest(start: float, end: float) -> float:
            probe = subprocess.run(
                ["ffmpeg", "-ss", str(start), "-to", str(end), "-i", out, "-af", "volumedetect", "-f", "null", "-"],
                capture_output=True,
                text=True,
                check=True,
            ).stderr
            return float(probe.split("max_volume: ")[1].split(" dB")[0])

        assert loudest(0.1, 0.15) > -30 and loudest(0.25, 0.45) < -60, "a click on the count-in beat, silence around it"


def test_voiced_span_and_spread() -> None:
    hum = np.zeros(16000 * 6, dtype=np.float32)
    hum[16000 * 1 : int(16000 * 3.5)] = 0.3  # a hum at 1-3.5 s
    hum[int(16000 * 4.5) :] = 0.3  # the next line from 4.5 s
    span = voiced_span(hum, 16000, 0.5, 5.5)
    assert span is not None and np.allclose(span, (1.0, 3.5), atol=0.06), span
    assert voiced_span(np.zeros(16000, dtype=np.float32), 16000, 0, 1) is None, "silence: nothing to place the line on"
    assert spread(["Hmm,", "uh-huh"], 1.0, 4.0) == [
        {"text": "Hmm,", "start": 1.0, "end": 2.2, "score": None},
        {"text": "uh-huh", "start": 2.2, "end": 4.0, "score": None},
    ], "words share the span by length"


def test_trim_to_voice() -> None:
    voice = np.zeros(16000 * 6, dtype=np.float32)
    voice[16000 : 16000 * 2] = 0.3  # «redemption» sung at 1-2 s
    voice[16000 * 5 :] = 0.3  # the next verse from 5 s
    held = [{"text": "redemption", "start": 1.0, "end": 5.2, "score": 0.0}]
    assert trim_to_voice(held, voice, 16000)[0]["end"] == 2.0, "a word ends when the voice stops, not at the next verse"
    quiet = [{"text": "a", "start": 2.5, "end": 3.0, "score": 0.0}]
    assert trim_to_voice(quiet, voice, 16000) == quiet, "a word over silence keeps its timing"


def test_untangle() -> None:
    lines = [
        {"text": "Goliath", "words": [{"text": "Goliath", "start": 58.5, "end": 59.7, "score": 0.0}]},
        {"text": "Uh-huh", "words": [{"text": "Uh-huh", "start": 59.2, "end": 60.0, "score": 0.0}]},
    ]
    assert untangle(lines)[0]["words"][0]["end"] == 59.18, "the last word gives way to the next line"


def test_verify_catches_session_mistakes() -> None:
    from dzhura_helper_bot.karaoke.verify import check_ass, check_lines, check_words

    voice = np.zeros(16000 * 20, dtype=np.float32)
    voice[16000 : 16000 * 3] = 0.3  # sung at 1-3 s
    voice[16000 * 15 :] = 0.3  # the next verse at 15 s
    stretched = [{"text": "redemption", "words": [{"text": "redemption", "start": 2.0, "end": 14.0}]}]
    assert any("over silence" in str(p) for p in check_words(stretched, voice))
    lost = [{"text": "Hmm", "words": [{"text": "Hmm", "start": 6.0, "end": 7.0}]}]
    assert any("no one sings" in str(p) for p in check_words(lost, voice))

    overlap = [
        {"text": "A", "words": [{"text": "A", "start": 1.0, "end": 3.0}]},
        {"text": "B", "words": [{"text": "B", "start": 2.0, "end": 4.0}]},
    ]
    assert any("starts before" in str(p) for p in check_lines(overlap, []))
    squeezed = [
        {
            "text": "a b c d e f g h i",
            "words": [{"text": x, "start": 1 + k * 0.1, "end": 1.05 + k * 0.1} for k, x in enumerate("abcdefghi")],
        }
    ]
    assert any("squeezed" in str(p) for p in check_lines(squeezed, []))

    no_marker = build_ass([{"text": "Раз", "words": [w("Раз", 10.0, 10.5)]}], 1280, 720, "T").replace(
        ",Marker,", ",Other,"
    )
    assert any("no marker" in str(p) for p in check_ass(no_marker, [{"text": "Раз", "words": [w("Раз", 10.0, 10.5)]}]))
    fine = build_ass([{"text": "Раз", "words": [w("Раз", 10.0, 10.5)]}], 1280, 720, "T")
    assert check_ass(fine, [{"text": "Раз", "words": [w("Раз", 10.0, 10.5)]}]) == []


def test_silent_runs() -> None:
    voice = np.zeros(16000 * 20, dtype=np.float32)
    voice[16000 : 16000 * 3] = 0.3
    voice[16000 * 8 : 16000 * 9] = 0.3
    line = lambda t: {"text": "Боже", "words": [{"text": "Боже", "start": t, "end": t + 0.5}]}  # noqa: E731
    assert silent_runs([line(1.0), line(15.0), line(16.0), line(8.0)], voice, 16000) == [(1, 2)], (
        "the two «Боже» past the end, together"
    )


def test_realign_run_skips_lines_between_tangled_neighbours() -> None:
    clip = _Clip(np.zeros((20000, 1), dtype=np.float32), None, 20, "eng", np.zeros(16000 * 400, dtype=np.float32))
    line = lambda text, t: {"text": text, "words": [{"text": text, "start": t, "end": t + 0.5}]}  # noqa: E731
    aligned = [line("Before", 209.6), line("Lost", 210.16), line("After", 201.87)]
    expected = [dict(a) for a in aligned]
    _realign_run(clip, aligned, 1, 1)  # the window would run from 210.1 back to 201.87
    assert aligned == expected


def test_voiced_regions() -> None:
    voice = np.zeros(16000 * 12, dtype=np.float32)
    for a, b in [(1, 2), (4, 5.5), (7, 7.2), (9, 11)]:  # (7, 7.2) is a blip
        voice[int(a * 16000) : int(b * 16000)] = 0.3
    assert voiced_regions(voice, 16000, 0, 12) == [(1.0, 2.0), (4.0, 5.5), (9.0, 11.0)]


def test_hold_lone_words() -> None:
    voice = np.zeros(16000 * 8, dtype=np.float32)
    voice[16000 : int(2.6 * 16000)] = 0.3
    voice[5 * 16000 : 6 * 16000] = 0.3
    lines = [
        {"text": "Боже", "words": [{"text": "Боже", "start": 1.0, "end": 1.6}]},
        {
            "text": "дай сил",
            "words": [{"text": "дай", "start": 5.0, "end": 5.4}, {"text": "сил", "start": 5.4, "end": 6.0}],
        },
    ]
    held = hold_lone_words(lines, voice, 16000)
    assert held[0]["words"][0]["end"] == 2.6
    assert held[1] == lines[1]


def test_job_without_a_url_is_rejected():
    from pydantic import ValidationError

    from dzhura_helper_bot.karaoke.karaoke import Job

    with pytest.raises(ValidationError, match="url"):
        Job.model_validate({"id": "x", "versions": ["music"], "data_dir": "d"})


def test_finished_finds_videos_made_before(tmp_path):
    from dzhura_helper_bot.karaoke.karaoke import finished

    meta = {"artist": "A", "track": "B", "title": "A - B"}
    (tmp_path / "A - B (Vocals).mp4").write_bytes(b"v")
    (tmp_path / "A - B (Vocals) (HQ).mp4").write_bytes(b"hq")
    assert finished(str(tmp_path), meta, ["vocals"]) == [
        (str(tmp_path / "A - B (Vocals).mp4"), str(tmp_path / "A - B (Vocals) (HQ).mp4"))
    ]
    assert finished(str(tmp_path), meta, ["vocals", "music"]) is None


def test_place_words_redoes_only_the_steps_its_change_touches(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def fake_align(vocals_wav: str, lines: list[Line], language: str) -> list[dict]:
        calls.append("align")
        return [{"text": ln["text"], "words": [w(ln["text"], 1.0, 2.0)]} for ln in lines]

    def fake_mark(work: str, vocals_wav: str, aligned: list[dict], meta: dict, token: str | None) -> bool:
        calls.append("singers")
        found = [1] * len(aligned)
        with open(os.path.join(work, "singers.json"), "w", encoding="utf-8") as f:
            json.dump({"count": 2, "lines": found}, f)
        for ln, singer in zip(aligned, found, strict=True):
            ln["singer"] = singer
        return True

    monkeypatch.setattr(karaoke_module, "align", fake_align)
    monkeypatch.setattr(singers_module, "mark_singers", fake_mark)
    work = str(tmp_path)
    vocals = os.path.join(work, "vocals.wav")
    with open(vocals, "wb") as f:
        f.write(b"voice")
    lines: list[Line] = [{"text": "Раз", "lrc_start": None}]
    meta = {"artist": "A", "track": "T", "title": "A - T"}

    first = place_words(work, vocals, lines, "uk", meta, None)
    assert calls == ["align", "singers"]
    assert first[0]["singer"] == 1

    assert place_words(work, vocals, lines, "uk", meta, None) == first  # nothing changed: both reused
    assert calls == ["align", "singers"]

    place_words(work, vocals, lines, "uk", {**meta, "artist": "A, B"}, None)  # who sings may change, the words did not
    assert calls == ["align", "singers", "singers"]

    place_words(work, vocals, [Line(text="Два", lrc_start=None)], "uk", meta, None)  # new lyrics: both again
    assert calls == ["align", "singers", "singers", "align", "singers"]


def test_words_in_gives_nothing_when_the_window_is_too_short_for_the_text() -> None:
    # the aligner crashes the whole process when a window has fewer frames than the text has letters
    clip = _Clip(np.zeros((30, 1), dtype=np.float32), None, 20, "ukr", np.zeros(16000, dtype=np.float32))
    assert clip.words_in("Тисячі людей, ти самотня теж", 0, 30, "edges") is None


class Stubbed:
    """`run` with the heavy steps replaced: what check_song finds comes from `finds`, one list per call."""

    def __init__(self, tmp_path, monkeypatch: pytest.MonkeyPatch, finds: list[list]) -> None:
        from dzhura_helper_bot.karaoke import separate as separate_module

        self.work = str(tmp_path)
        self.events: list[dict] = []
        self.checks = 0
        self.spreads = 0
        self.rendered: list[str] = []
        self.sounds: list[str] = []
        self.singers_in_ass: list[list[int | None]] = []
        self.finds = finds
        self.video_problems: list = []
        self.storyboards: list[tuple] = []
        self.storyboard_error: Exception | None = None
        self.sheets = 1
        self.mix = Mix("stems/karaoke.wav", 0.0, [])
        self.mix_problems: list = []
        self.video_checks: list[tuple[str, str]] = []
        meta = {"artist": "A", "track": "T", "title": "A - T", "duration": 30.0, "width": 1280, "height": 720}
        monkeypatch.setattr(karaoke_module, "fetch", lambda *_: (self.work, meta))
        monkeypatch.setattr(karaoke_module, "save_poster", lambda *_: None)
        monkeypatch.setattr(separate_module, "separate", lambda _: ("vocals.wav", "music.wav"))
        monkeypatch.setattr(
            karaoke_module, "listen", lambda *_: {"lines": [], "text": "раз", "language": "uk", "words": []}
        )
        monkeypatch.setattr(karaoke_module, "place_words", self.place_words)
        monkeypatch.setattr(karaoke_module, "count_in", lambda _: (0.0, None))
        monkeypatch.setattr(karaoke_module, "build_ass", self.build_ass)
        monkeypatch.setattr(karaoke_module, "check_song", self.check_song)
        monkeypatch.setattr(karaoke_module, "vocals", lambda _: np.zeros(16000, dtype=np.float32))
        monkeypatch.setattr(karaoke_module, "spread_crammed", self.spread_crammed)
        monkeypatch.setattr(karaoke_module, "render", self.render)
        monkeypatch.setattr(karaoke_module, "mix_backing", lambda *_: self.mix)
        monkeypatch.setattr(karaoke_module, "check_mix", lambda _: self.mix_problems)
        monkeypatch.setattr(karaoke_module, "check_video", self.check_video)
        monkeypatch.setattr(karaoke_module, "check_timing", lambda _work: [])
        monkeypatch.setattr(
            karaoke_module, "timing_round", lambda _work, aligned, problems, _write: (aligned, problems)
        )
        monkeypatch.setattr(karaoke_module, "adlib_round", lambda _w, aligned, *_: aligned)
        monkeypatch.setattr(
            karaoke_module, "syllable_round", lambda _work, aligned, problems, _write: (aligned, problems)
        )
        monkeypatch.setattr(karaoke_module, "check_fill", lambda _video, _ass: [])
        monkeypatch.setattr(karaoke_module, "storyboard", self.storyboard)
        monkeypatch.setattr(karaoke_module, "emit", self.events.append)

    def place_words(self, *_) -> list[dict]:
        return [{"text": "Раз", "words": [w("Раз", 10.0, 11.0)], "singer": 1}]

    def build_ass(self, lines: list[dict], *_) -> str:
        self.singers_in_ass.append([ln.get("singer") for ln in lines])
        return "ass " + " ".join(str(ln["words"][0]["start"]) for ln in lines)

    def check_song(self, work: str) -> list:
        self.checks += 1
        return self.finds[min(self.checks, len(self.finds)) - 1]

    def spread_crammed(self, lines: list[dict], _voiced) -> list[dict]:
        self.spreads += 1
        return [{**ln, "words": [w("Раз", 12.0 + self.spreads, 13.0 + self.spreads)]} for ln in lines]

    def render(self, ass_path: str, outputs: list, *_, **__) -> list[tuple[str, str]]:
        self.sounds = [sound for sound, _ in outputs]
        with open(ass_path, encoding="utf-8") as f:
            self.rendered.append(f.read())
        return [(out, out) for _, out in outputs]

    def storyboard(self, video: str, lines: list[dict], pause: float, out_dir: str, extra: list[float]) -> list[str]:
        if self.storyboard_error:
            raise self.storyboard_error
        self.storyboards.append((video, lines, pause, out_dir, extra))
        return [os.path.join(out_dir, "sheet-01.jpg")] * self.sheets

    def check_video(self, video: str, music: str, *_) -> list:
        self.video_checks.append((os.path.basename(video), music))
        return self.video_problems

    def run(self, **job) -> dict:
        job = {"versions": ["music"], **job}
        karaoke_module.run(karaoke_module.Job(url="u", id="x", data_dir="d", lyrics_text="Раз", **job))
        return next(e for e in self.events if "video" in e)


def test_run_spreads_crammed_lines_and_checks_again(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from dzhura_helper_bot.karaoke.verify import Problem

    squeezed = Problem("squeezed", 10.0, "«Раз» squeezed into 0.2 s")
    stub = Stubbed(tmp_path, monkeypatch, [[squeezed], []])
    video = stub.run()
    assert stub.spreads == 1 and stub.checks == 2, "one fix, then a check of the fixed song"
    assert stub.rendered == ["ass 13.0"], "the render is of the fixed lines"
    with open(os.path.join(stub.work, "aligned.json"), encoding="utf-8") as f:
        fixed = json.load(f)
    assert fixed[0]["words"][0]["start"] == 13.0 and "singer" not in fixed[0]
    assert video["problems"] == []


def test_run_fixes_at_most_twice(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from dzhura_helper_bot.karaoke.verify import Problem

    stuck = Problem("misplaced-word", 10.0, "«Раз» starts where no one sings")
    stub = Stubbed(tmp_path, monkeypatch, [[stuck]])
    video = stub.run()
    assert stub.spreads == 2 and stub.checks == 3
    assert video["problems"] == [str(stuck)], "what the fixes did not cure goes to the video event"


def test_run_stops_when_no_fix_applies(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from dzhura_helper_bot.karaoke.verify import Problem

    hang = Problem("hang", 20.0, "«Раз» stays 4.0 s after it is sung")
    stub = Stubbed(tmp_path, monkeypatch, [[hang]])
    video = stub.run()
    assert stub.spreads == 0 and stub.checks == 1
    assert video["problems"] == [str(hang)]


def test_run_adds_the_video_checks_to_the_problems_and_the_file(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(karaoke_module, "BACKING_VOCALS", True)
    from dzhura_helper_bot.karaoke.verify import Problem

    hang = Problem("hang", 20.0, "«Раз» stays 4.0 s after it is sung")
    stub = Stubbed(tmp_path, monkeypatch, [[hang]])
    stub.video_problems = [Problem("length", 5.0, "picture 30.0 s, sound 29.0 s")]
    video = stub.run()
    assert video["problems"] == ["0:05.00 picture 30.0 s, sound 29.0 s", "0:20.00 «Раз» stays 4.0 s after it is sung"]
    with open(os.path.join(stub.work, "A - T (Karaoke) - verify.txt"), encoding="utf-8") as f:
        assert f.read().splitlines()[2:] == video["problems"], "after the lyrics and voice lines"


def test_run_one_colour_makes_every_singer_0(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    stub = Stubbed(tmp_path, monkeypatch, [[]])
    stub.run()
    assert stub.singers_in_ass == [[1]], "the singers stay as marked by default"
    stub = Stubbed(tmp_path, monkeypatch, [[]])
    stub.run(one_colour=True)
    assert stub.singers_in_ass == [[0]]


def test_run_makes_the_storyboard_once_before_the_videos(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    from dzhura_helper_bot.karaoke.verify import Problem

    hang = Problem("hang", 20.0, "«Раз» stays 4.0 s after it is sung")
    stub = Stubbed(tmp_path, monkeypatch, [[hang]])
    stub.run(versions=["music", "vocals"])
    kinds = [
        next(k for k in ("storyboard", "video") if k in e) for e in stub.events if "storyboard" in e or "video" in e
    ]
    assert kinds == ["storyboard", "video", "video"], "one storyboard for both versions, ahead of the first video"
    ((video, _, pause, out_dir, extra),) = stub.storyboards
    assert video == os.path.join(stub.work, "A - T (Karaoke).mp4") and pause == 0.0 and extra == [20.0]
    event = next(e for e in stub.events if "storyboard" in e)["storyboard"]
    assert event == {
        "sheets": [os.path.join(stub.work, "storyboard", "sheet-01.jpg")],
        "expected": os.path.join(stub.work, "storyboard", "expected.json"),
    }


def test_run_still_makes_the_videos_when_the_storyboard_fails(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    stub = Stubbed(tmp_path, monkeypatch, [[]])
    stub.storyboard_error = RuntimeError("no font")
    stub.run(versions=["music", "vocals"])
    assert [k for e in stub.events for k in ("storyboard", "video") if k in e] == ["video", "video"]


def test_run_sends_no_storyboard_event_without_sheets(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    stub = Stubbed(tmp_path, monkeypatch, [[]])
    stub.sheets = 0
    stub.run()
    assert [k for e in stub.events for k in ("storyboard", "video") if k in e] == ["video"]


def test_run_renders_the_karaoke_version_from_the_backing_mix(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(karaoke_module, "BACKING_VOCALS", True)
    from dzhura_helper_bot.karaoke.verify import Problem

    stub = Stubbed(tmp_path, monkeypatch, [[]])
    stub.mix = Mix("stems/karaoke.wav", 3.5, [(30.0, 45.0)])
    stub.mix_problems = [Problem("voice-in-line", 12.0, "voice under a line")]
    stub.run(versions=["music", "vocals"])
    assert stub.sounds == ["stems/karaoke.wav", "clip"], "the vocals version keeps the clip's own sound"
    assert stub.video_checks == [
        ("A - T (Karaoke).mp4", "stems/karaoke.wav"),
        ("A - T (Vocals).mp4", "music.wav"),
    ], "the mix is checked against itself, the clip against the music"
    with open(os.path.join(stub.work, "A - T (Karaoke) - verify.txt"), encoding="utf-8") as f:
        assert f.read().splitlines() == [
            "lyrics: own, variant 1",
            "voice kept outside the lines: 3.5 s",
            "0:12.00 voice under a line",
            "0:30.00 voice with no lyrics for 15.0 s, cut",
        ]
    with open(os.path.join(stub.work, "A - T (Vocals) - verify.txt"), encoding="utf-8") as f:
        assert f.read() == "lyrics: own, variant 1\nOK", "the mix problems are of the karaoke version only"


def test_run_keeps_the_bracketed_backing_in_aligned_json_and_hides_it_on_screen(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dzhura_helper_bot.karaoke.backing import split_backing

    stub = Stubbed(tmp_path, monkeypatch, [[]])
    monkeypatch.setattr(karaoke_module, "BACKING_VOCALS", True)
    sung = {"text": "Раз (Раз)", "words": [w("Раз", 10.0, 11.0), w("(Раз)", 11.1, 11.8)], "singer": 1}
    monkeypatch.setattr(karaoke_module, "place_words", lambda *_: [sung])
    mixed: list[list[dict]] = []
    monkeypatch.setattr(karaoke_module, "mix_backing", lambda _work, lines, *_: mixed.append(lines) or stub.mix)
    stub.run()
    with open(os.path.join(stub.work, "aligned.json"), encoding="utf-8") as f:
        written = json.load(f)
    assert written[0]["text"] == "Раз (Раз)" and [x["text"] for x in written[0]["words"]] == ["Раз", "(Раз)"]
    assert "backing" not in written[0], "aligned.json keeps the full lines"
    assert split_backing(written)[0]["backing"] == [{"text": "(Раз)", "start": 11.1, "end": 11.8}]
    assert mixed[0][0]["backing"] == split_backing(written)[0]["backing"], "the mix gets the lines with their backing"
    ((_, shown, *_),) = stub.storyboards
    assert [x["text"] for x in shown[0]["words"]] == ["Раз"]


def test_run_renders_the_karaoke_version_from_the_plain_music_by_default(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dzhura_helper_bot.karaoke.verify import Problem

    stub = Stubbed(tmp_path, monkeypatch, [[]])
    mixed: list[object] = []
    monkeypatch.setattr(karaoke_module, "mix_backing", lambda *_: mixed.append(1) or stub.mix)
    stub.mix_problems = [Problem("voice-in-line", 12.0, "voice under a line")]
    stub.run()
    assert not karaoke_module.BACKING_VOCALS and mixed == [], "the mix is built only when the option is on"
    assert stub.sounds == ["music.wav"]
    assert stub.video_checks == [("A - T (Karaoke).mp4", "music.wav")]
    with open(os.path.join(stub.work, "A - T (Karaoke) - verify.txt"), encoding="utf-8") as f:
        assert f.read() == "lyrics: own, variant 1\nOK", "no mix line and no mix checks"


def test_run_spreads_the_full_lines_and_hides_the_brackets_only_in_the_subtitles(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dzhura_helper_bot.karaoke.align import SAMPLE_RATE, spread_crammed, voiced_frames
    from dzhura_helper_bot.karaoke.verify import Problem

    squeezed = Problem("squeezed", 10.0, "«Раз» squeezed into 0.3 s")
    stub = Stubbed(tmp_path, monkeypatch, [[squeezed], []])
    # a crammed line with its echo in brackets, voiced from 10 to 12 s, then a line sung at 14-15 s
    sung = [
        {
            "text": "Раз два три (Раз два)",
            "singer": 1,
            "words": [
                w("Раз", 10.0, 10.1),
                w("два", 10.1, 10.2),
                w("три", 10.2, 10.3),
                w("(Раз", 11.0, 11.5),
                w("два)", 11.5, 12.0),
            ],
        },
        {"text": "Чотири", "singer": 1, "words": [w("Чотири", 14.0, 15.0)]},
    ]
    samples = np.zeros(16 * SAMPLE_RATE, dtype=np.float32)
    samples[10 * SAMPLE_RATE : 12 * SAMPLE_RATE] = 0.5
    samples[14 * SAMPLE_RATE : 15 * SAMPLE_RATE] = 0.5
    monkeypatch.setattr(karaoke_module, "place_words", lambda *_: json.loads(json.dumps(sung)))
    monkeypatch.setattr(karaoke_module, "spread_crammed", spread_crammed)
    monkeypatch.setattr(karaoke_module, "vocals", lambda _: samples)
    shown_in_ass: list[list[dict]] = []
    monkeypatch.setattr(karaoke_module, "build_ass", lambda lines, *_: shown_in_ass.append(lines) or "ass")

    stub.run()

    expected = spread_crammed(json.loads(json.dumps(sung)), voiced_frames(samples, SAMPLE_RATE))
    assert expected[0]["words"][2]["end"] == 10.3, "with the echo counted, the line is not crammed: nothing moves"
    with open(os.path.join(stub.work, "aligned.json"), encoding="utf-8") as f:
        written = json.load(f)
    assert [ln["words"] for ln in written] == [ln["words"] for ln in expected], "timing is done on the full lines"
    assert written[0]["text"] == "Раз два три (Раз два)"
    assert [[x["text"] for x in ln["words"]] for ln in shown_in_ass[-1]] == [["Раз", "два", "три"], ["Чотири"]]
    assert shown_in_ass[-1][0]["words"] == expected[0]["words"][:3]


def _round(monkeypatch: pytest.MonkeyPatch, heard: list | None, after: list) -> tuple[list, list, list]:
    from dzhura_helper_bot.karaoke.verify import Problem

    original = [{"text": "Раз", "words": [{"text": "Раз", "start": 1.0, "end": 1.4}]}]
    moved = [{"text": "Раз", "words": [{"text": "Раз", "start": 2.0, "end": 2.4}]}]
    before = [Problem("word-time", 1.0, "a")]
    monkeypatch.setattr(karaoke_module, "heard_marks", lambda _work: heard)
    monkeypatch.setattr(karaoke_module, "second_marks", lambda _work: [])
    monkeypatch.setattr(karaoke_module, "vocals", lambda _work: np.zeros(16000))
    monkeypatch.setattr(karaoke_module, "in_doubt", lambda *_: True)
    monkeypatch.setattr(karaoke_module, "move_agreed", lambda *_: moved)
    monkeypatch.setattr(karaoke_module, "check_song", lambda _work: after)
    written: list = []
    result = karaoke_module.timing_round("work", original, before, written.append)
    assert result[0] in (original, moved)
    return written, [original, moved], [result[0], result[1], before]


def test_timing_round_keeps_a_move_that_adds_no_problem(monkeypatch: pytest.MonkeyPatch) -> None:
    written, (original, moved), (lines, problems, before) = _round(monkeypatch, [], [])
    assert written == [moved]
    assert lines is moved and problems == []


def test_timing_round_undoes_a_move_that_adds_a_problem(monkeypatch: pytest.MonkeyPatch) -> None:
    from dzhura_helper_bot.karaoke.verify import Problem

    after = [Problem("overlap", 1.0, "a"), Problem("overlap", 2.0, "b")]
    written, (original, moved), (lines, problems, before) = _round(monkeypatch, [], after)
    assert written == [moved, original]
    assert lines is original and problems is before


def test_timing_round_writes_nothing_without_whisper_marks(monkeypatch: pytest.MonkeyPatch) -> None:
    written, (original, _), (lines, problems, before) = _round(monkeypatch, None, [])
    assert written == [] and lines is original and problems is before


def test_adlib_round_writes_and_returns_the_lines_with_an_ad_lib(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "karaoke.ass").write_text("", encoding="utf-8")
    aligned = [{"text": "Раз", "words": [{"text": "Раз", "start": 1.0, "end": 1.4}]}]
    out = [*aligned, {"text": "а", "adlib": True, "words": []}]
    monkeypatch.setattr(karaoke_module, "no_text_spans", lambda *_: [(8.0, 14.0)])
    monkeypatch.setattr(karaoke_module, "vocals", lambda _work: np.zeros(1))
    monkeypatch.setattr(karaoke_module, "voiced_frames", lambda *_: np.zeros(400, bool))
    monkeypatch.setattr(karaoke_module, "add_adlibs", lambda *_: out)
    written: list = []
    assert karaoke_module.adlib_round(str(tmp_path), aligned, 0.0, [], written.append) is out
    assert written == [out]


def test_adlib_round_writes_nothing_when_no_ad_lib_is_added(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "karaoke.ass").write_text("", encoding="utf-8")
    aligned = [{"text": "Раз", "words": [{"text": "Раз", "start": 1.0, "end": 1.4}]}]
    monkeypatch.setattr(karaoke_module, "no_text_spans", lambda *_: [])
    monkeypatch.setattr(karaoke_module, "vocals", lambda _work: np.zeros(1))
    monkeypatch.setattr(karaoke_module, "voiced_frames", lambda *_: np.zeros(400, bool))
    written: list = []
    assert karaoke_module.adlib_round(str(tmp_path), aligned, 0.0, [], written.append) is aligned
    assert written == []


def test_place_words_pairs_singers_with_the_real_lines_only(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    work = str(tmp_path)
    vocals_wav = os.path.join(work, "vocals.wav")
    with open(vocals_wav, "wb") as f:
        f.write(b"voice")
    lines: list[Line] = [{"text": "Раз", "lrc_start": None}]
    real = {"text": "Раз", "words": [w("Раз", 1.0, 2.0)]}
    ad_lib = {"text": "а", "adlib": True, "words": [w("а", 8.0, 9.0)]}
    monkeypatch.setattr(karaoke_module, "align", lambda *_: [dict(real)])
    monkeypatch.setattr(
        singers_module,
        "mark_singers",
        lambda work, *_: Path(work, "singers.json").write_text(json.dumps({"count": 1, "lines": [2]})) or True,
    )
    meta = {"artist": "A", "track": "T", "title": "A - T"}
    place_words(work, vocals_wav, lines, "uk", meta, None)
    with open(os.path.join(work, "aligned.json"), "w", encoding="utf-8") as f:
        json.dump([real, ad_lib], f)  # the song written back with its ad-lib
    out = place_words(work, vocals_wav, lines, "uk", meta, None)
    assert [ln["text"] for ln in out] == ["Раз"] and out[0]["singer"] == 2


def test_a_line_split_by_a_long_gap_is_reported() -> None:
    from dzhura_helper_bot.karaoke.verify import check_lines

    split = [
        {"text": "Ой, що це", "words": [w("Ой,", 145.96, 146.06), w("що", 146.06, 147.46), w("це", 167.92, 168.0)]}
    ]
    assert [p.check for p in check_lines(split, [])] == ["split-line"]
