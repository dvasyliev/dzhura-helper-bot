from collections.abc import Callable

from dzhura_helper_bot.karaoke.singers import artist_names, singer_count, vocalists


def meta(artist: str | None = None, track: str | None = None, title: str = "", description: str = "") -> dict:
    return {"artist": artist, "track": track, "title": title, "description": description}


def finds(names: list[str] | None) -> Callable[..., list[str] | None]:
    return lambda *_: names


def boom(*_: object) -> list[str]:
    raise AssertionError("must not be called")


def test_vocalists_from_description() -> None:
    desc = "Provided to YouTube by UMG\n\nVocalist: Шугар\nVocalist: Настя Борщ\nComposer: X"
    assert vocalists(desc) == ["Шугар", "Настя Борщ"]


def test_vocalists_skips_backing_and_dedupes() -> None:
    assert vocalists("Vocalists: A & B\nBacking Vocalist: C\nvocalist: A") == ["A", "B"]


def test_artist_names_splits() -> None:
    assert artist_names("Chico, Qatoshi & 100лиця") == ["Chico", "Qatoshi", "100лиця"]
    assert artist_names("Jerry Heil feat. YARMAK") == ["Jerry Heil", "YARMAK"]
    assert artist_names("A x B") == ["A", "B"]
    assert artist_names("Coldplay") == ["Coldplay"]


def test_description_wins() -> None:
    m = meta("A, B, C", "Song", description="Vocalist: A\nVocalist: B")
    assert singer_count(m, "t", find=finds(["A", "B", "C"])) == 2


def test_genius_wins_over_title() -> None:
    assert singer_count(meta("A & B", "Song"), "t", find=finds(["A"])) == 1


def test_genius_miss_falls_back_to_title() -> None:
    assert singer_count(meta("A & B", "Song"), "t", find=finds(None)) == 2


def test_no_token_uses_title() -> None:
    assert singer_count(meta("A & B", "Song"), None, find=boom) == 2


def test_title_split_when_artist_missing() -> None:
    assert singer_count(meta(title="A, B - Song (Official Video)"), "t", find=finds(None)) == 2


def test_capped_at_four() -> None:
    assert singer_count(meta("A, B, C, D, E, F", "Song"), None) == 4


def test_nothing_known_is_one() -> None:
    assert singer_count(meta(title="Just a video"), "t", find=boom) == 1


def test_old_meta_without_description() -> None:
    m = meta("A & B", "Song")
    del m["description"]
    assert singer_count(m, None) == 2
