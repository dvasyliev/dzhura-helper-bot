import numpy as np

from dzhura_helper_bot.karaoke.hums import end_adlib_hums, end_hums_at_voice, hums_early


def line(*words: tuple[str, float, float]) -> dict:
    return {"text": " ".join(w[0] for w in words), "words": [{"text": t, "start": a, "end": b} for t, a, b in words]}


def voice(*spans: tuple[float, float], length: float = 30.0) -> np.ndarray:
    voiced = np.zeros(int(length * 20), bool)
    for a, b in spans:
        voiced[int(a * 20) : int(b * 20)] = True
    return voiced


def test_hums_lit_before_their_voice_ends_are_laid_over_it() -> None:
    # ШОВКОВИЦЯ 3:00: the last two «Ой, йо-йо-йой» lit 0.8-2.0 while the voice sings them to 4.2; no model hears them
    lines = [
        line(("Рана", 0.0, 0.5)),
        line(("Ой,", 0.8, 0.9), ("йо-йо-йой", 1.1, 1.25)),
        line(("Ой,", 1.6, 1.7), ("йо-йо-йой", 1.7, 2.0)),
    ]
    voiced = voice((0.0, 0.5), (0.8, 1.3), (1.5, 2.25), (2.4, 4.2))

    assert hums_early(lines, [], voiced) == {2: 4.2}
    laid = end_hums_at_voice(lines, [], voiced)
    assert laid[0] is lines[0]
    assert [(w["start"], w["end"]) for ln in laid[1:] for w in ln["words"]] == [
        (0.8, 1.3),  # «Ой» on its own stretch of voice: the boundary moved to the silence 0.2 s away
        (1.5, 2.25),
        (2.4, 3.05),
        (3.05, 4.2),
    ]


def test_a_hum_followed_by_a_line_inside_its_voice_is_left() -> None:
    lines = [line(("Ой,", 0.8, 0.9), ("йо-йо-йой", 1.1, 1.25)), line(("Рана", 2.0, 3.0))]

    assert end_hums_at_voice(lines, [], voice((0.8, 3.0))) is lines


def test_a_hum_whisper_hears_keeps_its_words_and_ends_with_its_voice() -> None:
    # ШОВКОВИЦЯ 0:35: Whisper hears where «Ой, йо-йо-йой» begins, but «йо-йо-йой» ended 1.2 s before its voice
    lines = [line(("Ой,", 0.8, 2.0), ("йо-йо-йой", 2.0, 2.5))]
    heard = [{"text": "Ой-йой-йой", "start": 0.8, "end": 1.3}]

    assert hums_early(lines, heard, voice((0.8, 4.0))) == {0: 4.0}
    [laid] = end_hums_at_voice(lines, heard, voice((0.8, 4.0)))
    assert [(w["start"], w["end"]) for w in laid["words"]] == [(0.8, 2.0), (2.0, 4.0)]


def test_a_heard_hum_whose_voice_goes_on_over_2_s_is_left() -> None:
    # ШОВКОВИЦЯ 2:38: the voice sings on 3.5 s after a heard «Ой, йо-йо-йой», a new «Ой» the lyrics lack
    lines = [line(("Ой,", 0.8, 2.0), ("йо-йо-йой", 2.0, 2.5))]
    heard = [{"text": "Ой-йой-йой", "start": 0.8, "end": 1.3}]

    assert end_hums_at_voice(lines, heard, voice((0.8, 6.0))) is lines


def test_only_ad_lib_hums_end_with_their_voice_after_the_ad_lib_round() -> None:
    # ШОВКОВИЦЯ 1:34: the backing «Ой, йо-йо-йой» laid from Whisper's words was lit to 95.5, sung to 96.25
    lines = [
        line(("Ой,", 0.8, 1.0), ("йо-йо-йой", 1.0, 1.5)),
        {**line(("Ой,", 6.0, 7.0), ("йо-йо-йой", 7.0, 7.5)), "adlib": True},
    ]
    voiced = voice((0.8, 3.0), (6.0, 9.0))

    laid = end_adlib_hums(lines, [], voiced)

    assert laid[0] is lines[0]
    assert laid[1]["words"][-1]["end"] == 9.0
    assert laid[1]["adlib"]


def test_no_ad_lib_hum_to_end_gives_the_lines_back() -> None:
    lines = [line(("Ой,", 0.8, 1.0), ("йо-йо-йой", 1.0, 1.5))]

    assert end_adlib_hums(lines, [], voice((0.8, 3.0))) is lines
