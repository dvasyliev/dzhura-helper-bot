from dzhura_helper_bot.karaoke.etalon import Point, errors, off, score

SONG = "Song"


def line(*words: tuple[str, float, float]) -> dict:
    return {"text": " ".join(w for w, _, _ in words), "words": [{"text": w, "start": a, "end": b} for w, a, b in words]}


LINES = [
    line(("А", 4.26, 4.54), ("ми", 4.54, 4.67)),
    line(("(А", 7.0, 7.3), ("ти)", 7.3, 7.6)),
    line(("Ой,", 10.0, 12.1)),
]


def test_errors_measure_the_nearest_same_word_ignoring_case_and_punctuation() -> None:
    points = [
        Point(SONG, "А", 3.88),
        Point(SONG, "а", 7.1),
        Point(SONG, "Ой", 2.0, "end"),
        Point(SONG, "ой", 12.0, "end"),
    ]

    assert [e for _, e in errors(SONG, LINES, points)] == [0.38, -0.1, None, 0.1]


def test_errors_skip_points_of_other_songs() -> None:
    assert errors(SONG, LINES, [Point("Other", "А", 4.26)]) == []


def test_off_lists_each_point_over_the_tolerance_or_not_found() -> None:
    points = [Point(SONG, "А", 3.88), Point(SONG, "ми", 4.6), Point(SONG, "так", 5.0)]

    assert [(p.check, p.at, p.text) for p in off(errors(SONG, LINES, points))] == [
        ("etalon", 3.88, "«А» start +0.38 s"),
        ("etalon", 5.0, "«так» start not found"),
    ]


def test_score_counts_the_points_within_each_tolerance() -> None:
    assert score([0.0, -0.1, 0.2, 0.5, None]) == "etalon: 2/5 within 0.15 s, 3/5 within 0.3 s"
