"""Mistakes found in real songs, checked on snapshots of what the models saw there (karaoke/snapshot.py)."""

from pathlib import Path

import numpy as np
import pytest

from dzhura_helper_bot.karaoke import align as align_module
from dzhura_helper_bot.karaoke.align import SAMPLE_RATE
from dzhura_helper_bot.karaoke.agree import (
    follow_repeats,
    hums_on_words,
    in_doubt,
    move_agreed,
    move_agreed_lines,
    place_hums,
    snap_lines,
    start_at_voice,
    start_hums_at_voice,
)
from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.held import fit_held_hums, held_notes
from dzhura_helper_bot.karaoke.hums import end_adlib_hums, place_voice_hums
from dzhura_helper_bot.karaoke.listen import tidy_words
from dzhura_helper_bot.karaoke.lyrics import Line
from dzhura_helper_bot.karaoke.singer_labels import by_labels, parse_sections
from dzhura_helper_bot.karaoke.singers import TOGETHER, assign, assign_with_margins
from dzhura_helper_bot.karaoke.snapshot import load
from dzhura_helper_bot.karaoke.sounding import flashes, late_starts, unlit
from dzhura_helper_bot.karaoke.syllables import fit_words, vote_priors
from dzhura_helper_bot.karaoke.unsung import cut_unsung

SONGS = Path(__file__).parent / "fixtures" / "songs"


def moved(lines: list[dict], by: float) -> list[dict]:
    return [
        {
            **ln,
            "words": [{**w, "start": round(w["start"] + by, 3), "end": round(w["end"] + by, 3)} for w in ln["words"]],
        }
        for ln in lines
    ]


def aligned(name: str, monkeypatch: pytest.MonkeyPatch) -> tuple[dict, list[dict]]:
    """The snapshot and its lines as `align` places them, in seconds of the song."""
    data, clip = load(SONGS / name)
    start = data["from"]
    monkeypatch.setattr(align_module, "_load_clip", lambda _wav, _language: clip)
    lines: list[Line] = [
        {"text": ln["text"], "lrc_start": None if ln["lrc_start"] is None else ln["lrc_start"] - start}
        for ln in data["lines"]
    ]
    return data, moved(align_module.align("vocals.wav", lines, data["language"]), start)


def placed(name: str, monkeypatch: pytest.MonkeyPatch) -> tuple[dict, list[dict]]:
    """The snapshot's lines as `align` and then the timing round place them. The checks that keep or drop a round's
    result (they need the sound) are left out."""
    data, first = aligned(name, monkeypatch)
    snapped = snap_lines(first, data["heard"])
    if in_doubt(split_backing(snapped), data["heard"]):
        return data, move_agreed(snapped, data["second"], data["heard"])
    return data, snapped


def late_or_early(lines: list[dict], sung: dict[str, float]) -> dict[str, float]:
    """Each line whose singing start is known, with how far its first word is from it, when over 0.3 s."""
    at = {ln["text"]: ln["words"][0]["start"] for ln in lines}
    return {text: round(at[text] - start, 2) for text, start in sung.items() if abs(at[text] - start) > 0.3}


def starts(lines: list[dict], text: str) -> list[float]:
    return [ln["words"][0]["start"] for ln in split_backing(lines) if ln["text"] == text]


def test_ikona_outro_lights_each_line_where_it_is_sung(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 2:45-3:05: Whisper hears «Просто знайомі» a slot after where the aligner put it, behind an unheard
    # «У-у-у-у»; the lines ran one slot early and «У» was lit over the words
    data, lines = placed("001_ikona_outro", monkeypatch)

    assert starts(lines, "Просто знайомі") == pytest.approx([168.71, 173.35, 183.28], abs=0.3)
    assert hums_on_words(split_backing(lines), data["heard"]) == []


def test_ikona_outro_check_flags_a_hum_lit_over_the_next_line(monkeypatch: pytest.MonkeyPatch) -> None:
    # The same stretch as the aligner alone places it: `hum-on-words` reports the «У» lit where «Просто знайомі» is sung
    data, lines = aligned("001_ikona_outro", monkeypatch)

    assert [round(at) for at, _ in hums_on_words(split_backing(lines), data["heard"])] == [169]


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


def test_ikona_lays_an_echo_after_the_words_it_repeats(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 1:58-2:15: «Яблуко (Яблуко)», the echo in brackets sung too softly for the model; aligned as written, the
    # lines slid early, up to «Заблукав» on the voice of «Яблуко». The echo is backing: not shown
    _, lines = aligned("004_ikona_echo", monkeypatch)
    sung = {
        "Я Адам (Я Адам)": 118.85,
        "Ти — моє (Ти моє)": 121.25,
        "Яблуко (Яблуко)": 123.6,
        "Заблукав (Заблукав)": 126.05,
        "В темряві (В темряві)": 128.4,
        "Відпусти (Відпусти)": 130.85,
        "На губах (На губах)": 133.2,
    }

    assert late_or_early(lines, sung) == {}
    assert all([w["text"] for w in ln["words"]] == ln["text"].split() for ln in lines)
    words = [w for ln in lines for w in ln["words"]]
    assert all(a["start"] < b["start"] for a, b in zip(words, words[1:], strict=False))
    assert [ln["text"] for ln in split_backing(lines) if "(" in ln["text"]] == []


def test_ikona_leaves_out_bracketed_backing_the_model_does_not_hear(monkeypatch: pytest.MonkeyPatch) -> None:
    # ІКОНА 2:15-2:36: «Просто знай (Її голою. В голову)», backing in brackets too soft for the model; aligned as
    # written, «Просто знай» came 1.1 s late and «Вона ікона» too
    _, lines = aligned("006_ikona_backing", monkeypatch)
    sung = {
        "Ти мій кайф (Вона ікона, я ніколи не зможу бачити знову)": 135.62,
        "Просто знай (Її голою. В голову)": 140.38,
        "Вона ікона. Я ніколи": 145.52,
        "Не зможу бачити знову": 148.28,
        "Її голою. В голову": 150.7,
    }

    assert late_or_early(lines, sung) == {}


def test_tekhno_puts_a_line_the_model_did_not_hear_on_its_voice(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 0:33: «Зі сльозами змішав» is sung at 28.35-29.95 under a loud beat the model hears nothing in; the aligner
    # put it at 30.18, on the quiet before «Окей», 1.8 s after its LRC time
    # (the timing round would also move it, so `align` alone is checked: its own fix must hold)
    _, lines = aligned("007_tekhno_zi_slozamy", monkeypatch)

    assert late_or_early(lines, {"Зі сльозами змішав": 28.35}) == {}


def test_teresa_shares_the_intro_hums_between_their_two_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    # Teresa & Maria 0:00-0:17: two lines «У-у-у, у-у-у-у-у, у-у-у, у-у-у-у-у» sung as one melody twice (0.5-7.6 and
    # 7.7-17.3); no model hears a held «у», so the aligner put most of line 2's hums on line 1 and line 2 in 1.3 s
    data, lines = placed("008_teresa_intro_hums", monkeypatch)
    _, clip = load(SONGS / "008_teresa_intro_hums")

    first, second, *_ = align_module.spread_crammed(lines, align_module.voiced_frames(clip.samples, SAMPLE_RATE))

    span = [ln["words"][-1]["end"] - ln["words"][0]["start"] for ln in (first, second)]
    assert first["words"][0]["start"] < 1.0
    assert 6.5 < second["words"][0]["start"] < 9.0
    assert second["words"][-1]["end"] <= 17.4
    assert min(span) > 0.6 * max(span)


def test_teresa_lights_a_hum_where_whisper_hears_it(monkeypatch: pytest.MonkeyPatch) -> None:
    # Teresa & Maria 0:34: «У-у-у-у-у» is sung at 34.1-36.8 (Whisper hears «У -у -у -у!» there) but was lit at 36.9, so
    # it flashed for 0.9 s right before «Давай, мала, палай»
    data, lines = placed("009_teresa_late_hum", monkeypatch)

    hums = [ln["words"][0]["start"] for ln in place_hums(lines, tidy_words(data["heard"])) if ln["text"] == "У-у-у-у-у"]

    assert hums[0] == pytest.approx(34.1, abs=0.3)


def test_teresa_lays_an_unheard_chorus_as_its_heard_repeat(monkeypatch: pytest.MonkeyPatch) -> None:
    # Teresa & Maria 1:09: in the second chorus Whisper hears nothing (one made-up word over 22 s), and the aligner
    # squeezed «З нами мама» in 1.3 s early. The first chorus at 0:50.9 is heard where we show it, and the second
    # aligner lays the repeat with the same gaps from 67.8
    data, lines = placed("010_teresa_chorus_repeat", monkeypatch)

    moved = follow_repeats(lines, data["second"], tidy_words(data["heard"]))

    assert starts(moved, "З нами мама Тереза й Діва Марія") == [
        pytest.approx(50.92, abs=0.1),
        pytest.approx(67.8, abs=0.3),
    ]


def test_onlifans_keeps_a_partly_timed_line_off_the_end_of_the_line_before(monkeypatch: pytest.MonkeyPatch) -> None:
    # Онліфанс 0:17: LRCLIB times «А ти роками робиш всім лате» but not the two lines before it. Aligned again inside
    # its LRC window, the line was pressed against the window's start (just after «позор», placed late) and «А», «ти»,
    # «роками» lit 0.6–0.8 s after both other models hear them (the second aligner from 17.72)
    data, lines = aligned("024_onlifans_partly_timed_verse", monkeypatch)

    assert starts(lines, "А ти роками робиш всім лате") == [pytest.approx(18.28, abs=0.1)]


def test_shovkovytsia_lays_a_line_stretched_after_its_first_word(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 1:32: «Рана» was held 4 s and the rest of the line lit 3.8 s after both other models hear it; the
    # move was undone, as it left a hum the lyrics lack with no line, and «Ой, йо-йо-йой» was not taken for a hum
    data, first = aligned("011_shovkovytsia_stretched_line", monkeypatch)
    heard = tidy_words(data["heard"])
    laid = place_hums(move_agreed_lines(snap_lines(first, heard), data["second"], heard), heard)
    [line] = [ln for ln in laid if ln["text"] == "Рана ніяк не загоїться" and ln["words"][0]["start"] > 85]
    assert [w["start"] for w in line["words"]] == pytest.approx([89.96, 90.3, 90.82, 90.98], abs=0.15)
    hums = [ln["words"][0]["start"] for ln in laid if ln["text"] == "Ой, йо-йо-йой"]
    assert hums == pytest.approx([97.06, 100.38], abs=0.15)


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


def sung_by(name: str) -> dict[str, list[int]]:
    """The singer each line of a `--singers` snapshot gets by the whole split (site labels first, then the voice), by text."""
    data = load(SONGS / name)[0]
    voices = data["voices"]
    vectors = np.load(SONGS / f"{name}.npz")["voices"].astype(np.float32)
    voice, sure = assign_with_margins(voices["lines"], lambda _lines: vectors, voices["count"])
    sections = parse_sections(voices["site"]) if voices["site"] else []
    final = by_labels(voices["lines"], sections, voice, sure).final if sections else voice
    sung: dict[str, list[int]] = {}
    for ln, singer in zip(voices["lines"], final, strict=True):
        if data["from"] <= ln["words"][0]["start"] < data["to"]:
            sung.setdefault(ln["text"], []).append(singer)
    return sung


def test_teresa_colours_a_line_by_the_singers_the_site_names_for_its_part() -> None:
    # Teresa & Maria 0:20-0:56: the verse is alyona alyona's alone, the chorus from 0:51 is sung by both (green)
    sung = sung_by("020_teresa_singers_by_labels")
    verse = [s for text, singers in sung.items() for s in singers if text.startswith(("Що би", "Мані-мані"))]
    chorus = sung["З нами мама Тереза й Діва Марія"] + sung["Босі, ніби по лезу, йшли по землі"]
    assert TOGETHER not in verse
    assert chorus == [TOGETHER, TOGETHER]


def test_shovkovytsia_colours_the_chorus_both_singers_sing_in_green() -> None:
    # ШОВКОВИЦЯ 0:09-0:35: «Ой, що це коїться» is sung by IVAN LIULENOV and DAMNITSKYI together; Genius has no text, so
    # the owner's lyrics.txt names the singers in its part headers
    sung = sung_by("021_shovkovytsia_together_chorus")
    assert sung["Ой, що це коїться"] == [TOGETHER] * len(sung["Ой, що це коїться"])


def test_shovkovytsia_colours_each_bold_chorus_line_in_green() -> None:
    # ШОВКОВИЦЯ 0:21-0:32: the second half of the first chorus is sung by both; «Ой, зацвіла шовковиця на околицях»
    # was blue while it lacked the `<b>` mark the lines around it have in the owner's lyrics
    sung = sung_by("027_shovkovytsia_chorus_bold_line")
    assert sung["Ой, зацвіла шовковиця на околицях"][-1] == TOGETHER


def test_shovkovytsia_colours_verse_one_by_ivan_alone() -> None:
    # ШОВКОВИЦЯ 0:44-1:10: «[Куплет 1: IVAN LIULENOV]» in the owner's lyrics
    sung = sung_by("022_shovkovytsia_verse_one")
    assert {s for text, v in sung.items() if text.startswith(("Переглядаю", "Never")) for s in v} == {0}


def test_shovkovytsia_colours_verse_two_by_damnitskyi_alone() -> None:
    # ШОВКОВИЦЯ 1:40-2:10: «[Куплет 2: DAMNITSKYI]» in the owner's lyrics; IVAN LIULENOV, heard first at 1:40, is 0
    sung = sung_by("023_shovkovytsia_verse_two")
    verse = {s for text, v in sung.items() if text.startswith(("Це щось", "Обіймай", "Ти та")) for s in v}
    assert verse == {1}


def test_tekhno_starts_a_word_where_its_voice_begins(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 0:17: «Вона» lit at 14.88, held 1 s over the pause before the voice; the second aligner starts it at 15.98
    data, lines = aligned("012_tekhno_word_over_silence", monkeypatch)
    _, clip = load(SONGS / "012_tekhno_word_over_silence")
    before = np.zeros(round(data["from"] * 20), bool)  # the frames start at the snapshot's start
    voiced = np.concatenate([before, align_module.voiced_frames(clip.samples, SAMPLE_RATE)])

    started = start_at_voice(lines, data["second"], voiced)

    assert [w["start"] for ln in started for w in ln["words"] if w["text"] == "Вона"] == [pytest.approx(15.98, abs=0.2)]


def test_tekhno_ends_a_word_where_both_other_models_end_it(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 1:20: «танцював» held to 78.96 over the backing «(і танцював!)»; Whisper and the second aligner end it at 78.3
    _, lines = placed("013_tekhno_late_end", monkeypatch)

    ends = [w["end"] for ln in lines for w in ln["words"] if w["text"] == "танцював"]

    assert ends == [pytest.approx(78.3, abs=0.2)]


def test_shovkovytsia_lights_an_unheard_hum_where_its_voice_begins(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 0:08: the second «Ой, йо-йо-йой» sung from 5.45 was lit at 7.64 (Whisper hears no hum there)
    data, lines = placed("014_shovkovytsia_late_hum", monkeypatch)
    _, clip = load(SONGS / "014_shovkovytsia_late_hum")
    voiced = align_module.voiced_frames(clip.samples, SAMPLE_RATE)  # the snapshot starts at the song's start

    started = start_hums_at_voice(lines, data["heard"], voiced)

    assert starts(started, "Ой, йо-йо-йой") == [pytest.approx(0.22, abs=0.2), pytest.approx(5.45, abs=0.2)]


def test_shovkovytsia_shows_the_chorus_line_without_the_words_not_sung(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 2:20: sung «Ой, зацвіла шовковиця» and at once «не заспокоїться»; the lyrics' «на околицях» was lit
    data, lines = placed("015_shovkovytsia_unsung_tail", monkeypatch)

    texts = [ln["text"] for ln in cut_unsung(lines, data["heard"])]

    assert "Ой, зацвіла шовковиця" in texts and "Ой, зацвіла шовковиця на околицях" not in texts


def test_shovkovytsia_holds_each_oi_as_long_as_its_note(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 0:00-0:43: each «Ой» of «Ой, йо-йо-йой» is one note held 1.6-1.9 s, and «йо-йо-йой» begins where the
    # pitch leaves it; «Ой» was lit in 0.6-0.8 s (0:06, 0:33, 0:39) and the first «йо-йо-йой» began 0.3 s late
    data, lines = placed("016_shovkovytsia_held_oi", monkeypatch)
    _, clip = load(SONGS / "016_shovkovytsia_held_oi")
    voiced = align_module.voiced_frames(clip.samples, SAMPLE_RATE)  # the snapshot starts at the song's start

    fitted = fit_held_hums(place_hums(lines, data["heard"], voiced), held_notes(data["pitch"], data["from"]))

    oi = [ln["words"] for ln in fitted if ln["text"] == "Ой, йо-йо-йой"]
    assert [w[0]["end"] for w in oi] == [
        pytest.approx(2.13, abs=0.2),
        pytest.approx(7.58, abs=0.2),
        pytest.approx(34.38, abs=0.2),
        pytest.approx(39.93, abs=0.2),
    ]
    assert [w[1]["start"] for w in oi] == [pytest.approx(w[0]["end"], abs=0.05) for w in oi]
    assert oi[3][0]["start"] == pytest.approx(38.0, abs=0.2)


def test_shovkovytsia_lays_the_last_hums_over_their_voice(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 3:00: the last two «Ой, йо-йо-йой» were lit in 1.25 s (180.8-182.0) while the voice sings them to
    # 184.2; Whisper hears nothing there
    data, lines = placed("017_shovkovytsia_outro_hums", monkeypatch)
    _, clip = load(SONGS / "017_shovkovytsia_outro_hums")
    silence = np.zeros(int(data["from"] * 20), bool)  # the snapshot starts at 160 s
    voiced = np.concatenate([silence, align_module.voiced_frames(clip.samples, SAMPLE_RATE)])

    oi = [ln["words"] for ln in place_voice_hums(lines, data["heard"], voiced) if ln["text"] == "Ой, йо-йо-йой"]

    assert [w[0]["start"] for w in oi] == [pytest.approx(180.75, abs=0.2), pytest.approx(182.4, abs=0.2)]
    assert oi[0][1]["end"] == pytest.approx(182.25, abs=0.2)
    assert oi[1][1]["end"] == pytest.approx(184.2, abs=0.2)


def test_shovkovytsia_ends_heard_hums_with_their_voice(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 0:35 and 0:40: Whisper hears both «Ой, йо-йо-йой», but «йо-йо-йой» was lit to 35.56 and 41.06 while
    # its notes are sung to 36.75 and 42.25
    data, lines = placed("018_shovkovytsia_heard_hums", monkeypatch)
    _, clip = load(SONGS / "018_shovkovytsia_heard_hums")
    silence = np.zeros(int(data["from"] * 20), bool)  # the snapshot starts at 26 s
    voiced = np.concatenate([silence, align_module.voiced_frames(clip.samples, SAMPLE_RATE)])

    laid = fit_held_hums(place_voice_hums(lines, data["heard"], voiced), held_notes(data["pitch"], data["from"]))

    oi = [ln["words"] for ln in laid if ln["text"] == "Ой, йо-йо-йой"]
    assert [w[0]["start"] for w in oi] == [pytest.approx(32.42, abs=0.2), pytest.approx(38.0, abs=0.2)]
    # the voice of the cut ends up to 0.2 s later than that of the whole song
    assert [w[1]["end"] for w in oi] == [pytest.approx(36.75, abs=0.25), pytest.approx(42.25, abs=0.25)]


def test_shovkovytsia_ends_a_backing_hum_with_its_voice() -> None:
    # ШОВКОВИЦЯ 1:34: the backing «Ой, йо-йо-йой» the ad-lib round lays from Whisper's words was lit to 95.5 while its
    # notes are sung to 96.25; the lines are those the song was made with
    data, clip = load(SONGS / "019_shovkovytsia_backing_hums")
    silence = np.zeros(int(data["from"] * 20), bool)  # the snapshot starts at 84 s
    voiced = np.concatenate([silence, align_module.voiced_frames(clip.samples, SAMPLE_RATE)])
    words = [("Рана", 89.96, 90.2), ("ніяк", 90.3, 90.74), ("не", 90.82, 90.86), ("загоїться", 90.98, 91.68)]
    lines = [
        {"text": "Рана ніяк не загоїться", "words": [{"text": t, "start": a, "end": b} for t, a, b in words]},
        {
            "text": "Ой, йо-йо-йой",
            "adlib": True,
            "words": [
                {"text": "Ой,", "start": 91.76, "end": 93.824},
                {"text": "йо-йо-йой", "start": 93.824, "end": 95.5},
            ],
        },
        {"text": "Ой, йо-йо-йой", "words": [{"text": "Ой,", "start": 97.06, "end": 99.264}]},
    ]

    laid = end_adlib_hums(lines, data["heard"], voiced)

    assert laid[1]["words"][0] == lines[1]["words"][0]
    assert laid[1]["words"][1]["end"] == pytest.approx(96.25, abs=0.25)


def post_chorus_hums(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    """ШОВКОВИЦЯ 1:22-1:48 (snapshot 028) as the timing round lays its hums."""
    data, lines = placed("028_shovkovytsia_post_chorus_hums", monkeypatch)
    _, clip = load(SONGS / "028_shovkovytsia_post_chorus_hums")
    silence = np.zeros(int(data["from"] * 20), bool)  # the snapshot starts at 82 s
    voiced = np.concatenate([silence, align_module.voiced_frames(clip.samples, SAMPLE_RATE)])
    return place_voice_hums(lines, data["heard"], voiced)


def test_shovkovytsia_ends_a_heard_hum_before_the_line_after_it(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 1:40: «Ой, йо-йо-йой (йо-йо-йой)» was laid to 100.38, where Whisper hears the next hum, but
    # «Ой, йо-йо-йой» stays at 99.9, under 0.5 s from it; the overlap made the timing round drop every hum it laid
    laid = post_chorus_hums(monkeypatch)

    first, second = (ln["words"] for ln in laid if ln["text"].startswith("Ой, йо-йо-йой"))
    assert first[-1]["end"] <= second[0]["start"]


def test_shovkovytsia_lays_each_post_chorus_hum_where_whisper_hears_it(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ 1:31-1:43: Whisper hears three hums, at 91.76, 97.06 and 100.38, one for each line; «Рана» held
    # 4 s over the first one kept it out of reach
    laid = post_chorus_hums(monkeypatch)

    assert [ln["words"][0]["start"] for ln in laid if ln["text"].startswith(("Ой, йо", "Ой, ой"))] == [
        pytest.approx(91.76, abs=0.3),
        pytest.approx(97.06, abs=0.3),
        pytest.approx(100.38, abs=0.3),
    ]


def sung(name: str, monkeypatch: pytest.MonkeyPatch) -> tuple[list[dict], dict]:
    """The snapshot's lines as the timing and then the syllable round place them, in seconds of the stretch, and the
    snapshot (with its voice)."""
    data, lines = placed(name, monkeypatch)
    shown = moved(split_backing(lines), -data["from"])
    heard, second = (
        [{**w, "start": w["start"] - data["from"], "end": w["end"] - data["from"]} for w in data[k]]
        for k in ("heard", "second")
    )
    priors = vote_priors(shown, second, heard, data["voice"].onsets, {})
    return fit_words(shown, data["voice"], data["pitch"], priors), data


@pytest.mark.xfail(
    reason="three marks of four (both CTC aligners, LRCLIB, the onset) put «А» at 4.3; only Whisper hears it at 3.88. "
    "A dearer skip of the voice before a line fixes it but moves lines off LRCLIB in other songs",
    strict=True,
)
def test_tekhno_lights_a_line_starting_a_where_its_voice_begins(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 0:04 and 0:10: «А» starting a line is sung from 3.85 and 10.37, but lit 0.4-0.5 s later; both CTC
    # aligners agree on the late time
    lines, data = sung("025_tekhno_late_a", monkeypatch)

    late = [text for _, text in late_starts(lines, data["voice"]) if text.startswith("«А»")]

    assert late == []


@pytest.mark.xfail(
    reason="three marks of four (both CTC aligners, LRCLIB, the onset) put «А» at 4.3; only Whisper hears it at 3.88. "
    "A dearer skip of the voice before a line fixes it but moves lines off LRCLIB in other songs",
    strict=True,
)
def test_tekhno_lights_no_word_of_the_first_verse_for_a_flash(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 0:04-0:08: «А ми з хлопцями не знали що це» is lit word by word for 0.1 s each (the shortest a word is lit)
    # while the voice holds each one longer
    lines, data = sung("025_tekhno_late_a", monkeypatch)

    first_verse = [ln for ln in lines if ln["text"] == "А ми з хлопцями не знали що це"][:1]

    assert flashes(first_verse, data["voice"]) == []


def test_tekhno_lights_zmishav_over_its_held_end(monkeypatch: pytest.MonkeyPatch) -> None:
    # ТЕХНО 0:28-0:31: «змішав» is held 28.78-30.69 with nothing lit; the word itself is lit at 30.70 for a flash
    lines, data = sung("026_tekhno_held_end", monkeypatch)

    assert [text for _, text in unlit(lines[:1], data["voice"]) if "змішав" in text] == []
