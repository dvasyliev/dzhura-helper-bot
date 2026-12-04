from dzhura_helper_bot.karaoke.agree import in_doubt


def line(*words: tuple[str, float, float]) -> dict:
    return {"text": " ".join(w[0] for w in words), "words": [{"text": t, "start": s, "end": e} for t, s, e in words]}


def test_clean_song_is_not_in_doubt() -> None:
    heard = [{"text": "Раз", "start": 1.1, "end": 1.6}, {"text": "два", "start": 2.0, "end": 2.5}]
    assert not in_doubt([line(("Раз", 1.0, 1.5), ("два", 2.0, 2.5))], heard)


def test_a_word_far_from_whispers_mark_is_in_doubt() -> None:
    assert in_doubt([line(("Раз", 1.0, 1.5))], [{"text": "раз", "start": 2.0, "end": 2.5}])


def test_a_word_whisper_did_not_hear_is_not_in_doubt() -> None:
    assert not in_doubt([line(("Раз", 1.0, 1.5))], [{"text": "інше", "start": 1.0, "end": 1.5}])


def test_backing_in_brackets_is_not_judged() -> None:
    row = {"text": "Раз (два)", "words": line(("Раз", 1.0, 1.5), ("(два)", 3.0, 3.5))["words"]}
    heard = [{"text": "Раз", "start": 1.0, "end": 1.5}, {"text": "два", "start": 5.0, "end": 5.5}]
    assert not in_doubt([row], heard)
