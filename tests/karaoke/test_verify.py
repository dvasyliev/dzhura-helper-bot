import json
import re
import wave
from pathlib import Path

import numpy as np
import pytest

from dzhura_helper_bot.karaoke.align import SAMPLE_RATE
from dzhura_helper_bot.karaoke.sounding import FRAME, Voice
from dzhura_helper_bot.karaoke.subtitles import build_ass, ts
from dzhura_helper_bot.karaoke import verify as verify_module
from dzhura_helper_bot.karaoke.verify import (
    Problem,
    check_after_voice,
    check_ass,
    check_entities,
    check_fit,
    check_labels,
    check_lines,
    check_mix,
    check_no_text,
    check_song,
    check_sync,
    check_voice_in_line,
    check_timing,
    check_word_times,
    verify,
)

ASS = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"


def lyric(show: float, hide: float, *words: tuple[str, float, float]) -> str:
    """A Lyric event as build_ass writes it: \\k waits and \\kf fills, counted from the time the line shows."""
    parts, cursor = ["{\\an2\\pos(640,600)\\fad(150,150)}"], round(show * 100)
    for text, start, end in words:
        if round(start * 100) > cursor:
            parts.append(f"{{\\k{round(start * 100) - cursor}}}")
            cursor = round(start * 100)
        parts.append(f"{{\\kf{round(end * 100) - cursor}}}{text} ")
        cursor = round(end * 100)
    return f"Dialogue: 2,{ts(show)},{ts(hide)},Lyric,,0,0,0,,{''.join(parts).rstrip()}\n"


def line(text: str, start: float, end: float, singer: int = 0, lrc: float | None = None) -> dict:
    return {"text": text, "singer": singer, "lrc_start": lrc, "words": [{"text": text, "start": start, "end": end}]}


def test_problem_reads_as_time_and_text() -> None:
    assert (
        str(Problem("hang", 5.26, "«Раз» stays 4.7 s after it is sung")) == "0:05.26 «Раз» stays 4.7 s after it is sung"
    )


def test_hang() -> None:
    problems = check_ass(ASS + lyric(10.0, 16.7, ("Раз", 10.5, 11.0), ("два", 11.2, 12.0)), [])
    assert [p.check for p in problems] == ["hang"]
    assert 12.0 <= problems[0].at <= 16.7 and "4.7 s" in problems[0].text


def test_early() -> None:
    problems = check_ass(ASS + lyric(0.5, 11.0, ("Раз", 10.0, 10.5)), [])
    assert [p.check for p in problems] == ["early"]
    assert 0.5 <= problems[0].at <= 10.0 and "9.5 s" in problems[0].text


def test_within_show_ahead_and_hide_after_is_fine() -> None:
    assert check_ass(ASS + lyric(7.0, 11.5, ("Раз", 10.0, 10.5)), []) == []


def vocals(*sung: tuple[float, float], seconds: int = 30) -> np.ndarray:
    samples = np.zeros(SAMPLE_RATE * seconds, dtype=np.float32)
    for a, b in sung:
        samples[int(a * SAMPLE_RATE) : int(b * SAMPLE_RATE)] = 0.3
    return samples


SHOWN = ASS + lyric(1.0, 10.5, ("Раз", 1.0, 10.0))


def test_no_text_on_a_loud_stretch_with_no_line() -> None:
    problems = check_no_text(SHOWN, vocals((1.0, 10.0), (15.0, 18.0)))
    assert [p.check for p in problems] == ["no-text"] and abs(problems[0].at - 15.0) < 0.15


def test_no_text_names_what_whisper_heard_there() -> None:
    # The owner: the lyrics are the original; words sung but in no lyric line are not shown, only reported
    heard = [{"text": "ей", "start": 15.2, "end": 15.6}, {"text": "гей!", "start": 16.0, "end": 16.5}]
    [problem] = check_no_text(SHOWN, vocals((1.0, 10.0), (15.0, 18.0)), heard=[*heard, {"text": "Раз", "start": 2.0}])
    assert problem.text.endswith("heard «ей гей!»")


def test_no_text_counts_the_count_in_pause() -> None:
    problems = check_no_text(ASS + lyric(3.0, 12.5, ("Раз", 3.0, 12.0)), vocals((1.0, 10.0), (15.0, 18.0)), 2.0)
    assert [p.check for p in problems] == ["no-text"] and abs(problems[0].at - 17.0) < 0.15


def test_no_text_excuses_the_backing_spans() -> None:
    samples = vocals((1.0, 10.0), (15.0, 18.0))
    assert check_no_text(SHOWN, samples, backing=[(15.0, 18.0)]) == []
    problems = check_no_text(SHOWN, samples, backing=[(15.0, 16.0)])
    assert [p.check for p in problems] == ["no-text"] and abs(problems[0].at - 16.0) < 0.15


def test_no_text_backing_spans_are_in_the_song_time_not_the_video_time() -> None:
    samples = vocals((1.0, 10.0), (15.0, 18.0))
    shown = ASS + lyric(3.0, 12.5, ("Раз", 3.0, 12.0))
    assert check_no_text(shown, samples, 2.0, backing=[(15.0, 18.0)]) == []
    assert [p.check for p in check_no_text(shown, samples, 2.0, backing=[(5.0, 8.0)])] == ["no-text"]


def test_no_text_short_stretch_is_fine() -> None:
    assert check_no_text(SHOWN, vocals((1.0, 10.0), (15.0, 16.5))) == []


def test_lines_without_lrc_times_still_get_the_other_checks() -> None:
    lines = [line("a", 1.0, 3.0), line("b", 2.0, 4.0)]
    problems = check_lines(lines, [line("a", 0, 0), line("b", 0, 0)])
    assert [p.check for p in problems] == ["overlap"]


def test_backing_in_brackets_is_judged_with_the_lead_only() -> None:
    def w(text: str, start: float, end: float = 0.0) -> dict:
        return {"text": text, "start": start, "end": end or start + 0.05}

    # «Просто знайомі (Що ми просто знайомі)» (ІКОНА, 3:04): the backing pressed after the lead, past the voice and
    # held over silence
    first = {"text": "Раз два три (Ти спробуй любить)", "lrc_start": None, "singer": 0}
    first["words"] = [
        w("Раз", 1.0),
        w("два", 1.5),
        w("три", 2.0),
        w("(Ти", 2.6),
        w("спробуй", 2.65),
        w("любить)", 4.0, 4.9),
    ]
    second = {"text": "Чотири", "lrc_start": None, "singer": 0, "words": [w("Чотири", 3.0)]}
    samples = np.zeros(5 * SAMPLE_RATE, dtype=np.float32)
    samples[1 * SAMPLE_RATE : int(3.5 * SAMPLE_RATE)] = 0.5

    assert check_lines([first, second], []) == []
    assert [p.check for p in verify_module.check_words([first, second], samples)] == []


def beat(seconds: float, sr: int = 11025, delay: float = 0.0) -> np.ndarray:
    """Clicks at 0, 0.5 and 1.25 s of every 2 s: a beat that repeats each 2 s, starting `delay` s in."""
    rng = np.random.default_rng(0)
    out = np.zeros(int(seconds * sr), dtype=np.float32)
    burst = (rng.standard_normal(int(0.02 * sr)) * 0.5).astype(np.float32)
    for bar in np.arange(0, seconds, 2.0):
        for click in (0.0, 0.5, 1.25):
            at = int((bar + click + delay) * sr)
            if at + len(burst) <= len(out):
                out[at : at + len(burst)] = burst
    return out


def test_sound_sync_ignores_a_whole_bar_shift() -> None:
    assert check_sync(beat(45, delay=2.0), beat(45), 0.0) == []


def test_sound_sync_catches_a_small_shift() -> None:
    problems = check_sync(beat(45, delay=0.3), beat(45), 0.0)
    assert [p.check for p in problems] == ["sound-sync"] and "+0.30 s" in problems[0].text


def test_check_song_times_are_on_the_video(tmp_path: Path) -> None:
    """Word checks run in the song's time, the ASS is on the video: both come out after the 2 s count-in."""
    (tmp_path / "stems").mkdir()
    with wave.open(str(tmp_path / "stems" / "vocals.wav"), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        f.writeframes((vocals((1.0, 3.0), (9.0, 10.0), seconds=10) * 32767).astype(np.int16).tobytes())
    lines = [line("Раз", 1.0, 2.0), line("Два", 6.0, 6.5)]  # «Два» is where no one sings
    (tmp_path / "aligned.json").write_text(json.dumps(lines), encoding="utf-8")
    (tmp_path / "lyrics.json").write_text(json.dumps([line("Раз", 0, 0), line("Два", 0, 0)]), encoding="utf-8")
    (tmp_path / "countin.json").write_text(json.dumps({"pause": 2.0, "beats": []}), encoding="utf-8")
    markers = "".join(f"Dialogue: 2,{ts(t - 1)},{ts(t + 0.05)},Marker,,0,0,0,,\n" for t in (3.0, 8.0))
    hangs = lyric(7.5, 13.0, ("Два", 8.0, 8.5))  # 4.5 s after «Два» on the video
    (tmp_path / "karaoke.ass").write_text(ASS + lyric(3.0, 4.2, ("Раз", 3.0, 4.0)) + hangs + markers, encoding="utf-8")
    problems = check_song(str(tmp_path))
    assert sorted((p.check, p.at) for p in problems) == [("hang", 10.75), ("misplaced-word", 8.0), ("silent-word", 8.0)]


def test_check_song_reads_the_full_lines_and_excuses_the_backing_not_in_the_subtitles(tmp_path: Path) -> None:
    (tmp_path / "stems").mkdir()
    with wave.open(str(tmp_path / "stems" / "vocals.wav"), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE)
        f.writeframes((vocals((0.5, 1.5), (5.0, 9.0), seconds=10) * 32767).astype(np.int16).tobytes())
    echo = {
        "text": "(Ей ой)",
        "singer": 0,
        "lrc_start": 5.0,
        "words": [{"text": "(Ей", "start": 5.0, "end": 8.0}, {"text": "ой)", "start": 8, "end": 9}],
    }
    lines = [line("Раз", 0.5, 1.5, lrc=0.5), echo]  # aligned.json holds the lines as they were sung, brackets in
    (tmp_path / "aligned.json").write_text(json.dumps(lines), encoding="utf-8")
    (tmp_path / "lyrics.json").write_text(json.dumps(lines), encoding="utf-8")
    (tmp_path / "karaoke.ass").write_text(ASS + lyric(0.5, 1.7, ("Раз", 0.5, 1.5)), encoding="utf-8")
    assert check_song(str(tmp_path)) == []


def mix(*voiced: tuple[float, float], sr: int = 11025, seconds: int = 10) -> tuple[np.ndarray, np.ndarray]:
    """A music bed (noise) and the same bed with a loud sine over each span in `voiced`."""
    music = (np.random.default_rng(1).standard_normal(sr * seconds) * 0.05).astype(np.float32)
    karaoke = music.copy()
    for a, b in voiced:
        t = np.arange(int(a * sr), int(b * sr)) / sr
        karaoke[int(a * sr) : int(b * sr)] += (0.1 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    return music, karaoke


def test_voice_in_line_fires_on_a_voice_under_a_line() -> None:
    music, karaoke = mix((2.0, 4.0))
    problems = check_voice_in_line([line("Раз два", 2.0, 4.0)], karaoke, music, 11025, 2.0)
    assert [(p.check, p.at, p.text) for p in problems] == [
        ("voice-in-line", 4.0, "voice left under the line «Раз два»")
    ]


def test_voice_in_line_ignores_a_voice_between_the_lines() -> None:
    music, karaoke = mix((6.0, 8.0))
    assert check_voice_in_line([line("Раз", 2.0, 4.0)], karaoke, music, 11025, 0.0) == []


def test_voice_in_line_passes_on_a_clean_mix() -> None:
    music, karaoke = mix()
    assert check_voice_in_line([line("Раз", 2.0, 4.0)], karaoke, music, 11025, 0.0) == []


def test_labels_on_screen() -> None:
    ass = (
        ASS
        + lyric(1.0, 5.0, ("Приспів:", 1.5, 2.0))
        + lyric(5.0, 9.0, ("Я", 5.5, 5.8), ("Адам", 5.8, 6.2), ("x2", 6.2, 6.5))
        + lyric(9.0, 13.0, ("Я", 9.5, 9.8), ("Адам", 9.8, 10.2), ("(Я", 10.2, 10.5), ("Адам)", 10.5, 10.9))
        + lyric(13.0, 17.0, ("Я", 13.5, 13.8), ("бачив", 13.8, 14.2), ("тебе", 14.2, 14.5), ("двічі", 14.5, 14.9))
        + lyric(17.0, 21.0, ("Я", 17.5, 17.8), ("Адам", 17.8, 18.2), ("(2", 18.2, 18.5), ("рази)", 18.5, 18.9))
    )
    problems = check_labels(ass)
    assert [(p.check, p.text) for p in problems] == [
        ("lyrics-label", "a label on screen: «Приспів:»"),
        ("lyrics-label", "a label on screen: «Я Адам x2»"),
        ("lyrics-label", "a label on screen: «Я Адам (2 рази)»"),
    ]
    assert problems[0].at == 1.5


def test_html_entities_on_screen() -> None:
    # Перша дискотека 1:28: «Сліпий Мс кричить &quot;де ваші руки?&quot; в мікрофон»
    ass = ASS + lyric(
        1.0, 5.0, ("кричить", 1.5, 2.0), ("&quot;де", 2.0, 2.5), ("руки?&#34;", 2.5, 3.0), ("R&B", 3.0, 3.5)
    )
    assert [(p.check, p.at, p.text) for p in check_entities(ass)] == [
        ("html-entity", 2.0, "HTML code on screen: «&quot;де»"),
        ("html-entity", 2.5, "HTML code on screen: «руки?&#34;»"),
    ]


def screen_text(text: str) -> str:
    """The ASS file of one line on screen at 1-5 s whose words are those of `text`."""
    words = text.split()
    step = 3.0 / len(words)
    return ASS + lyric(1.0, 5.0, *((w, 1.5 + i * step, 1.5 + (i + 1) * step) for i, w in enumerate(words)))


@pytest.mark.parametrize(
    "text",
    [
        "Я Адам x2.",
        "Я Адам (x2).",
        "Я Адам(x2)",
        "Я Адам [x2]",
        "Я Адам 2 р.",
        "Приспів 2р.",
        "Приспів (2р)",
        "Пр.:",
        "Я Адам-x2",
    ],
)
def test_labels_on_screen_in_every_marker_form(text: str) -> None:
    assert [p.check for p in check_labels(screen_text(text))] == ["lyrics-label"]


@pytest.mark.parametrize("text", ["Я бачив тебе двічі", "Два рази на день я тут", "Я Адам (Я Адам)", "Пройшов день"])
def test_sung_text_on_screen_is_not_a_label(text: str) -> None:
    assert check_labels(screen_text(text)) == []


def write_wav(path: Path, samples: np.ndarray, sr: int = 11025) -> None:
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes((samples * 32767).astype(np.int16).tobytes())


def song_with_mix(tmp_path: Path, voiced: tuple[float, float]) -> Path:
    """A song folder: one line 2-4 s, a 2 s count-in, a music stem and a karaoke stem with a voice over `voiced`."""
    music, karaoke = mix(voiced)
    (tmp_path / "stems").mkdir()
    write_wav(tmp_path / "stems" / "music.wav", music)
    write_wav(tmp_path / "stems" / "karaoke.wav", karaoke)
    (tmp_path / "aligned.json").write_text(json.dumps([line("Раз", 2.0, 4.0)]), encoding="utf-8")
    (tmp_path / "countin.json").write_text(json.dumps({"pause": 2.0, "beats": []}), encoding="utf-8")
    return tmp_path


def test_check_mix_reads_the_stems_in_the_song_folder(tmp_path: Path) -> None:
    problems = check_mix(str(song_with_mix(tmp_path, (2.0, 4.0))))
    assert [(p.check, p.at) for p in problems] == [("voice-in-line", 4.0)]


def test_check_mix_passes_a_voice_outside_the_lines(tmp_path: Path) -> None:
    assert check_mix(str(song_with_mix(tmp_path, (6.0, 8.0)))) == []


def test_verify_without_karaoke_wav_uses_music(tmp_path: Path) -> None:
    (tmp_path / "aligned.json").write_text(json.dumps([line("Раз", 2.0, 4.0)]), encoding="utf-8")
    assert check_mix(str(tmp_path)) == []


@pytest.mark.parametrize(
    ("video", "sound", "reported"),
    [
        ("A - T (Karaoke).mp4", "karaoke.wav", ["voice-in-line"]),
        ("A - T (Karaoke) (HQ).mp4", "karaoke.wav", ["voice-in-line"]),
        ("A - T (Vocals).mp4", "music.wav", []),
        ("A - T (Vocals) (HQ).mp4", "music.wav", []),
        ("A (Vocals) - T (Karaoke).mp4", "karaoke.wav", ["voice-in-line"]),
    ],
)
def test_verify_checks_the_mix_only_for_the_music_version(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, video: str, sound: str, reported: list[str]
) -> None:
    work = song_with_mix(tmp_path, (2.0, 4.0))
    heard: list[str] = []

    def check_video(_video: str, music: str, _pause: float, _clicks: list[float]) -> list[Problem]:
        heard.append(Path(music).name)
        return []

    monkeypatch.setattr(verify_module, "check_video", check_video)
    monkeypatch.setattr(verify_module, "check_song", lambda _work: [])
    monkeypatch.setattr(verify_module, "check_timing", lambda _work: [])
    monkeypatch.setattr(verify_module, "check_fill", lambda _video, _ass: [])
    (work / "karaoke.ass").write_text(ASS, encoding="utf-8")
    assert [p.check for p in verify(str(work), video)] == reported
    assert heard == [sound]


LATE = json.loads(
    (Path(__file__).parent / "fixtures" / "steps" / "003_ikona_word_time_late.json").read_text(encoding="utf-8")
)


def test_word_time_flags_the_words_both_other_marks_put_earlier() -> None:
    ass = ASS + "\n".join(LATE["events"]) + "\n"
    problems = check_word_times(ass, LATE["second"], LATE["heard"], 0.0)
    assert [p.text.split("»")[0] + "»" for p in problems] == ["«Просто»", "«знай»", "«Вона»", "«ікона.»"]
    assert all(p.check == "word-time" and "late" in p.text for p in problems)
    assert abs(problems[0].at - 141.46) < 0.01


def test_word_time_counts_the_count_in_pause() -> None:
    ass = ASS + lyric(4.0, 6.0, ("Раз", 5.0, 5.5))  # on the video, after a 2 s pause: 3.0 in the song
    marks = [{"text": "Раз", "start": 2.0, "end": 2.5}]
    assert [p.check for p in check_word_times(ass, marks, marks, 2.0)] == ["word-time"]
    assert check_word_times(ass, [{"text": "Раз", "start": 3.0, "end": 3.5}], marks, 2.0) == []


@pytest.mark.parametrize(
    ("second", "heard"),
    [
        ([{"text": "у-у-у", "start": 3.0, "end": 4.0}], [{"text": "у-у-у", "start": 7.0, "end": 8.0}]),  # both sides
        ([{"text": "у-у-у", "start": 3.0, "end": 4.0}], []),  # Whisper did not hear it
        ([{"text": "у-у-у", "start": 3.0, "end": 4.0}], [{"text": "у-у-у", "start": 5.2, "end": 6.2}]),  # one agrees
    ],
)
def test_word_time_reports_nothing_the_other_marks_do_not_both_settle(second: list[dict], heard: list[dict]) -> None:
    ass = ASS + lyric(4.0, 7.0, ("у-у-у", 5.0, 6.0))
    assert check_word_times(ass, second, heard, 0.0) == []


def test_word_time_passes_an_end_held_over_the_voice() -> None:
    # Гранули: «Танули,» starts on its note and is held on it; the other marks start it a little before the note and
    # end it 0.8 s early, where the voice still sounds
    ass = ASS + lyric(9.0, 12.0, ("Танули,", 10.0, 11.6))
    marks = [{"text": "Танули,", "start": 9.9, "end": 10.8}]
    voiced = np.zeros(round(13.0 / FRAME), dtype=bool)

    assert [p.check for p in check_word_times(ass, marks, marks, 0.0, Voice(voiced, np.array([])))] == ["word-time"]
    voiced[round(10.0 / FRAME) : round(11.6 / FRAME)] = True
    assert check_word_times(ass, marks, marks, 0.0, Voice(voiced, np.array([]))) == []


def test_word_time_passes_a_stretched_word_the_other_marks_hear_only_part_of() -> None:
    # Комети 1:27: «ко-ме-ти» is sung over 87.24-93.78; Whisper hears it at 90.88-91.70 and the second aligner ends it
    # at 91.70, so both put its end 2.1 s earlier, yet the whole stretch is the word
    ass = ASS + lyric(85.12, 93.98, ("Комети", 87.24, 93.78))
    second = [{"text": "Комети", "start": 87.26, "end": 91.7}]
    heard = [  # the line before ends «як комети,»: nearer by its start, it is another «комети»
        {"text": "комети,", "start": 85.24, "end": 85.98},
        {"text": "Комети.", "start": 90.88, "end": 91.7},
    ]

    assert check_word_times(ass, second, heard, 0.0) == []


def _voice_until_ten() -> np.ndarray:
    samples = np.zeros(SAMPLE_RATE * 20, dtype=np.float32)
    samples[: SAMPLE_RATE * 10] = 0.5  # the singer is done after 10 s; the song goes on to 20 s
    return samples


def _line(text: str, start: float) -> dict:
    return {"text": text, "words": [{"text": text, "start": start, "end": start + 0.5}]}


def test_after_voice_flags_a_line_that_starts_after_the_last_voiced_frame() -> None:
    # Måneskin «Beggin'»: lines laid after 3:30, where the stem has no voice
    lines = [_line("Раз", 2.0), _line("Майже", 10.5), _line("Кінець", 12.0)]
    problems = check_after_voice(lines, _voice_until_ten())
    assert [(p.check, p.at) for p in problems] == [("after-voice", 12.0)]


def test_after_voice_passes_when_every_line_starts_on_the_voice() -> None:
    assert check_after_voice([_line("Раз", 2.0), _line("Два", 9.0)], _voice_until_ten()) == []


def test_after_voice_of_a_silent_stem_is_nothing_to_judge() -> None:
    assert check_after_voice([_line("Раз", 2.0)], np.zeros(SAMPLE_RATE * 5, dtype=np.float32)) == []


def _timing_work(tmp_path: Path, heard_start: float) -> tuple[str, list[dict]]:
    words = [{"text": "Раз", "start": 1.0, "end": 1.5}]
    (tmp_path / "aligned.json").write_text(json.dumps([{"text": "Раз", "words": words}]), encoding="utf-8")
    (tmp_path / "karaoke.ass").write_text(ASS + lyric(0.5, 2.0, ("Раз", 1.0, 1.5)), encoding="utf-8")
    return str(tmp_path), [{"text": "Раз", "start": heard_start, "end": heard_start + 0.5}]


def test_check_timing_loads_no_second_model_for_a_clean_song(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    work, heard = _timing_work(tmp_path, 1.1)

    def no_second(_work: str) -> list[dict]:
        raise AssertionError("the second aligner must not load")

    monkeypatch.setattr(verify_module, "heard_marks", lambda _work: heard)
    monkeypatch.setattr(verify_module, "vocals", lambda _work: np.zeros(SAMPLE_RATE))
    monkeypatch.setattr(verify_module, "second_marks", no_second)
    assert check_timing(work) == []


def test_check_timing_runs_the_second_model_when_whisper_puts_a_word_off(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    work, heard = _timing_work(tmp_path, 2.0)
    monkeypatch.setattr(verify_module, "heard_marks", lambda _work: heard)
    monkeypatch.setattr(verify_module, "vocals", lambda _work: np.zeros(SAMPLE_RATE))
    monkeypatch.setattr(verify_module, "second_marks", lambda _work: heard)
    assert [p.check for p in check_timing(work)] == ["word-time"]


def test_no_text_spans_are_in_the_song_time_without_the_pause() -> None:
    shown = ASS + lyric(3.0, 12.5, ("Раз", 3.0, 12.0))
    [(start, end)] = verify_module.no_text_spans(shown, vocals((1.0, 10.0), (15.0, 18.0)), 2.0)
    assert abs(start - 15.0) < 0.15 and abs(end - 18.0) < 0.15


def test_check_lines_ignores_an_ad_lib_when_pairing_with_the_lrc() -> None:
    lines = [line("a", 1.0, 3.0), {**line("а-а", 4.0, 5.0), "adlib": True}, line("b", 6.0, 8.0)]
    lrc = [{"text": "a", "lrc_start": 1.0}, {"text": "b", "lrc_start": 6.0}]
    assert check_lines(lines, lrc) == []


def test_fit_flags_a_title_wider_than_the_frame() -> None:
    # The title card of «Порнофильмы, Котляров Владимир Андреевич — Это пройдёт» ran off both edges.
    title = "Порнофильмы, Котляров Владимир Андреевич — Это пройдёт"
    ass = build_ass([line("слово", 10.0, 11.0)], 1280, 720, "t").replace("}t\n", "}" + title + "\n")
    ass = re.sub(r"Style: Title,Arial,\d+", "Style: Title,Arial,84", ass)
    [problem] = check_fit(ass)
    assert problem.check == "fit"
    assert title in problem.text


def test_fit_flags_a_lyric_line_wider_than_the_frame() -> None:
    text = "Я буду чекати на тебе на даху до самого ранку і навіть тоді коли зійде сонце"
    ass = (
        "[Script Info]\nPlayResX: 1280\nPlayResY: 720\n\n[V4+ Styles]\n"
        "Style: Lyric,Arial,64,&H00E0901E&\n" + ASS + lyric(1.0, 5.0, (text, 1.5, 4.0))
    )
    [problem] = check_fit(ass)
    assert problem.at == 1.0


def test_fit_passes_what_build_ass_writes() -> None:
    long = "Я буду чекати на тебе на даху до самого ранку і навіть тоді коли зійде сонце над містом"
    words = [{"text": w, "start": 10 + k * 0.4, "end": 10.35 + k * 0.4} for k, w in enumerate(long.split())]
    title = "O.Torvald, Е.Галич, Д.Мизюк, Я.Вильчик, Р.Кальмук, В.Карпяк, Н.Райда — Радіомережі"
    assert check_fit(build_ass([{"text": long, "words": words}], 1280, 720, title)) == []
