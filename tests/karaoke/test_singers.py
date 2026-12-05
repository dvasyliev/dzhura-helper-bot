import json
from collections.abc import Callable

import numpy as np
import pytest
import responses

from dzhura_helper_bot.karaoke import singers
from dzhura_helper_bot.karaoke.lyrics import parse_plain
from dzhura_helper_bot.shared import genius
from dzhura_helper_bot.karaoke.singers import (
    TOGETHER,
    artist_names,
    assign,
    clusterable,
    credits,
    is_vocalization,
    mark_singers,
    refine,
    singer_count,
    vocalists,
)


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


def test_genius_never_counts_fewer_than_the_comma_names() -> None:
    # Genius files some duets under one joint artist («A & B»); a comma in the title always parts two artists.
    assert singer_count(meta("Jerry Heil, YARMAK", "Song"), "t", find=finds(["Jerry Heil & YARMAK"])) == 2


def test_genius_miss_is_unsure_so_one() -> None:
    assert singer_count(meta("A & B", "Song"), "t", find=finds(None)) == 1


def test_no_token_names_alone_are_unsure_so_one() -> None:
    assert singer_count(meta("A & B", "Song"), None, find=boom) == 1


def test_title_split_when_artist_missing_is_still_unsure() -> None:
    assert singer_count(meta(title="A, B - Song (Official Video)"), "t", find=finds(None)) == 1


def test_capped_at_four() -> None:
    assert singer_count(meta("A, B, C, D, E, F", "Song"), "t", find=finds(list("ABCDEF"))) == 4


def test_nothing_known_is_one() -> None:
    assert singer_count(meta(title="Just a video"), "t", find=boom) == 1


def test_old_meta_without_description() -> None:
    m = meta("A & B", "Song")
    del m["description"]
    assert singer_count(m, None) == 1


TECHNO = (
    "Vocalist: IVAN LIULENOV\nLyricist, Vocalist: DAMNITSKYI\n"
    "Mastering Engineer, Producer, Mixing Engineer: Андрій Подкалюк"
)
NEBO = (
    "Producer, Vocal Arranger: Роман Катрук\nProducer: Олексій Завгородній\n"
    "Mixing Engineer, Mastering Engineer: Vadym Lysytsia"
)


def test_a_vocalist_listed_after_another_role_counts() -> None:
    m = {"artist": "IVAN LIULENOV, DAMNITSKYI", "track": "ТЕХНО", "description": TECHNO}
    assert singer_count(m, None) == 2


def test_a_vocalist_with_other_roles_first_counts() -> None:
    assert vocalists("Vocalist, Composer Lyricist: IVAN LIULENOV") == ["IVAN LIULENOV"]


def test_credits_map_each_name_to_its_lower_case_roles() -> None:
    assert credits(TECHNO)["DAMNITSKYI"] == {"lyricist", "vocalist"}
    assert credits("Producer: A & B, C")["B"] == {"producer"}


def test_names_credited_only_as_producers_are_not_singers_and_unsure_is_one_colour() -> None:
    artist = "POSITIFF, Роман Катрук, Олексій Завгородній, Андрій Безкровний, pivlitrova mmsh"
    assert singer_count({"artist": artist, "track": "Небо нахилю", "description": NEBO}, None) == 1


def test_producers_are_not_sent_to_genius() -> None:
    sent: list[list[str]] = []

    def find(_token: str, names: list[str], _track: str) -> list[str] | None:
        sent.append(names)
        return None

    m = {"artist": "POSITIFF, Роман Катрук", "track": "Небо нахилю", "description": NEBO}
    assert singer_count(m, "tok", find=find) == 1
    assert sent == [["POSITIFF"]]


def test_names_alone_without_credits_or_genius_are_unsure() -> None:
    m = {"artist": "DOVI, Averin, CHURSANOV", "track": "Залишим, як є", "description": ""}
    assert singer_count(m, None) == 1


def test_genius_answer_is_sure() -> None:
    assert singer_count({"artist": "A, B", "track": "T", "description": ""}, "tok", find=finds(["A", "B"])) == 2


def test_no_description_key_one_artist() -> None:
    assert singer_count({"artist": "Мері", "track": "Ніжно"}, None) == 1


def line(text: str, start: float, end: float) -> dict:
    words = text.split()
    step = (end - start) / len(words)
    return {  # like aligned.json: the times are only on the words
        "text": text,
        "words": [{"text": w, "start": start + i * step, "end": start + (i + 1) * step} for i, w in enumerate(words)],
    }


def rows(*vectors: list[float]) -> Callable[[list[dict]], np.ndarray]:
    def embed(lines: list[dict]) -> np.ndarray:
        assert len(lines) == len(vectors), "only the clusterable lines are embedded"
        return np.array(vectors, dtype=float)

    return embed


def never(_: list[dict]) -> np.ndarray:
    raise AssertionError("must not embed")


def test_is_vocalization() -> None:
    assert is_vocalization(line("Ла-ла-ла у-у", 0, 2))
    assert is_vocalization(line("Oh oh na-na", 0, 2))
    assert not is_vocalization(line("ой ти дівчино", 0, 2))


def test_clusterable() -> None:
    assert clusterable(line("ой ти дівчино", 0, 2))
    assert not clusterable(line("ой ти дівчино", 0, 0.8)), "under 1 s"
    assert not clusterable(line("у-у", 0, 3))


def test_two_voices_split() -> None:
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7), line("пять шість", 8, 11), line("сім вісім", 12, 15)]
    embed = rows([1, 0.1], [0.1, 1], [0.9, 0], [0, 0.9])
    assert assign(lines, embed, 2) == [0, 1, 0, 1]


def test_first_line_is_singer_zero() -> None:
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7), line("пять шість", 8, 11)]
    assert assign(lines, rows([0, 1], [1, 0], [1, 0.1]), 2) == [0, 1, 1]


def test_vocalization_inherits_nearest() -> None:
    lines = [line("раз два", 0, 3), line("у-у", 3.2, 4), line("три чотири", 10, 13)]
    assert assign(lines, rows([1, 0], [0, 1]), 2) == [0, 0, 1]


def test_tie_takes_previous() -> None:
    lines = [line("раз два", 0, 3), line("ла-ла", 5, 6), line("три чотири", 8, 11)]
    assert assign(lines, rows([1, 0], [0, 1]), 2) == [0, 0, 1]


def test_too_few_lines_is_one_singer() -> None:
    lines = [line("раз два", 0, 3), line("у-у", 4, 5), line("ой", 6, 6.5)]
    assert assign(lines, never, 2) == [0, 0, 0]


def test_k_one_skips_embed() -> None:
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    assert assign(lines, never, 1) == [0, 0]


@pytest.fixture(autouse=True)
def no_site(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(singers, "site_sections", lambda _: None)


def test_mark_singers_takes_the_sites_labels_over_the_voice(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(singers, "singer_count", lambda *_: 2)
    monkeypatch.setattr(singers, "line_embedder", lambda _: rows([1, 0], [0, 1]))
    monkeypatch.setattr(singers, "site_sections", lambda _: "[Куплет: Б]\nраз два\n[Куплет: А]\nтри чотири")
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    mark_singers(str(tmp_path), "v.wav", lines, meta("А & Б", "S"), None)
    saved = json.loads((tmp_path / "singers.json").read_text())
    assert [ln["singer"] for ln in lines] == [0, 1] and saved["labels"] == [0, 1] and saved["voice"] == [0, 1]


def test_mark_singers_takes_the_owners_part_labels_before_the_sites(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(singers, "singer_count", lambda *_: 2)
    monkeypatch.setattr(singers, "line_embedder", lambda _: rows([1, 0], [0, 1]))
    monkeypatch.setattr(singers, "site_sections", lambda _: "[Куплет: Б]\nраз два\n[Куплет: А]\nтри чотири")
    (tmp_path / "lyrics.txt").write_text("[Куплет: А]\nраз два\nтри чотири\n", encoding="utf-8")
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    mark_singers(str(tmp_path), "v.wav", lines, meta("А & Б", "S"), None)
    saved = json.loads((tmp_path / "singers.json").read_text())
    assert [ln["singer"] for ln in lines] == [0, 0] and saved["labels"] == [0, 0]


def test_part_text_ignores_own_lyrics_that_name_nobody(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(singers, "site_sections", lambda _: "from the site")
    (tmp_path / "lyrics.txt").write_text("[Приспів]\nраз два\n", encoding="utf-8")
    assert singers.part_text(str(tmp_path), meta("А & Б", "S")) == "from the site"


def test_the_owners_part_headers_are_never_shown() -> None:
    own = "[Приспів: А & Б]\nраз два\n\n[Куплет 2: Б]\nтри чотири\n"
    assert [ln["text"] for ln in parse_plain(own)] == ["раз два", "три чотири"]


def test_mark_singers_writes_json(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(singers, "singer_count", lambda *_: 2)
    monkeypatch.setattr(singers, "line_embedder", lambda _: rows([1, 0], [0, 1]))
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    mark_singers(str(tmp_path), "v.wav", lines, meta("A & B", "S"), None)
    assert [ln["singer"] for ln in lines] == [0, 1]
    assert json.loads((tmp_path / "singers.json").read_text()) == {"count": 2, "lines": [0, 1]}


def test_solo_never_loads_model(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(singers, "line_embedder", boom)
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    mark_singers(str(tmp_path), "v.wav", lines, meta("Coldplay", "Yellow"), None)
    assert [ln["singer"] for ln in lines] == [0, 0]


def test_step_failure_falls_back_to_one_colour(tmp_path, monkeypatch: pytest.MonkeyPatch, capsys) -> None:
    def offline(_: str) -> None:
        raise OSError("no network")

    monkeypatch.setattr(singers, "singer_count", lambda *_: 2)
    monkeypatch.setattr(singers, "line_embedder", offline)
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    mark_singers(str(tmp_path), "v.wav", lines, meta("A & B", "S"), None)
    assert [ln["singer"] for ln in lines] == [0, 0]
    assert not (tmp_path / "singers.json").exists()
    assert "singers: OSError: no network" in capsys.readouterr().err


@responses.activate
def test_band_with_ampersand_is_one_singer() -> None:
    song = {"id": 1, "title": "Little Lion Man", "primary_artist": {"id": 3, "name": "Mumford & Sons"}}
    responses.get(f"{genius.API}/search", json={"response": {"hits": [{"type": "song", "result": song}]}})
    responses.get(
        f"{genius.API}/songs/1",
        json={"response": {"song": {"primary_artist": song["primary_artist"], "featured_artists": []}}},
    )
    assert singer_count(meta("Mumford & Sons", "Little Lion Man"), "t") == 1


def test_refine_moves_a_line_to_the_nearer_voice() -> None:
    # Line 2 was grouped with lines 0-1, but its voice is the one of lines 3-4.
    v = np.array([[1.0, 0.0], [1.0, 0.0], [0.3, 0.95], [0.0, 1.0], [0.0, 1.0]])
    v = v / np.linalg.norm(v, axis=1, keepdims=True)
    assert refine(v, np.array([0, 0, 0, 1, 1]), 2).tolist() == [0, 0, 1, 1, 1]


def test_refine_keeps_every_voice() -> None:
    # Moving the one line of voice 1 would leave it empty: the grouping stays.
    v = np.array([[1.0, 0.0], [1.0, 0.0], [0.9, 0.44]])
    assert refine(v, np.array([0, 0, 1]), 2).tolist() == [0, 0, 1]


def blob(centre: list[float], n: int, spread: float, seed: int) -> list[list[float]]:
    """n voice vectors scattered around one centre."""
    noise = np.random.default_rng(seed).normal(0, spread, (n, len(centre)))
    return (np.array(centre) + noise).tolist()


def numbered(n: int) -> list[dict]:
    return [line(f"рядок номер {i}", i * 4, i * 4 + 3) for i in range(n)]


def test_two_clearly_different_voices_keep_the_split() -> None:
    a, b = [1.0] + [0.0] * 15, [0.0] * 15 + [1.0]
    vectors = blob(a, 5, 0.02, 1) + blob(b, 5, 0.02, 2)
    assert assign(numbered(10), rows(*vectors), 2) == [0] * 5 + [1] * 5


def test_one_voice_split_in_two_is_one_colour() -> None:
    vectors = blob([1.0] * 64, 12, 0.3, 3)
    assert assign(numbered(12), rows(*vectors), 2) == [0] * 12


def test_one_line_per_voice_keeps_the_split() -> None:
    # With exactly k lines the silhouette score is undefined, so the check is skipped.
    lines = [line("раз два", 0, 3), line("три чотири", 4, 7)]
    assert assign(lines, rows([1, 0], [0.9, 0.1]), 2) == [0, 1]


def test_the_clearest_split_wins_over_the_credited_count() -> None:
    # Two voices far apart; the credits say 3, but cutting one voice in two scores lower than the 2-way split.
    a, b = [1.0] + [0.0] * 15, [0.0] * 15 + [1.0]
    vectors = blob(a, 8, 0.15, 4) + blob(b, 8, 0.15, 5)
    found = assign(numbered(16), rows(*vectors), 3)
    assert set(found) == {0, 1}
    assert found == [0] * 8 + [1] * 8


def test_three_clearly_different_voices_get_three_colours() -> None:
    centres = [[1.0, 0.0, 0.0] + [0.0] * 13, [0.0, 1.0, 0.0] + [0.0] * 13, [0.0, 0.0, 1.0] + [0.0] * 13]
    vectors = [v for i, c in enumerate(centres) for v in blob(c, 5, 0.02, 10 + i)]
    assert assign(numbered(15), rows(*vectors), 3) == [0] * 5 + [1] * 5 + [2] * 5


def test_no_split_of_one_voice_is_clear_enough_for_any_count() -> None:
    vectors = blob([1.0] * 64, 14, 0.3, 6)
    assert assign(numbered(14), rows(*vectors), 3) == [0] * 14


def test_a_line_both_voices_sing_is_together() -> None:
    # З якого ти поверху неба 2:29: the last chorus is sung by both; its voice is near both singers' (0.50-0.72), a
    # solo line's near the other singer's at most 0.44.
    a, b = [1.0] + [0.0] * 15, [0.0] * 15 + [1.0]
    both = [x + y for x, y in zip(a, b, strict=True)]
    vectors = blob(a, 5, 0.02, 1) + blob(b, 5, 0.02, 2) + blob(both, 3, 0.02, 3)
    assert assign(numbered(13), rows(*vectors), 2) == [0] * 5 + [1] * 5 + [TOGETHER] * 3


def test_a_short_line_between_takes_together_from_its_neighbour() -> None:
    a, b = [1.0] + [0.0] * 15, [0.0] * 15 + [1.0]
    both = [x + y for x, y in zip(a, b, strict=True)]
    lines = [*numbered(12), line("крила", 48.5, 49)]
    vectors = blob(a, 5, 0.02, 1) + blob(b, 5, 0.02, 2) + blob(both, 2, 0.02, 3)
    assert assign(lines, rows(*vectors), 2)[-1] == TOGETHER


def test_alike_voices_have_no_together() -> None:
    # ТЕХНО: two men's voices split less clearly, and every line is near both: none is taken for sung together.
    a, b = [1.0] + [0.0] * 15, [0.0] * 15 + [1.0]
    both = [x + y for x, y in zip(a, b, strict=True)]
    vectors = blob(a, 6, 0.25, 1) + blob(b, 6, 0.25, 2) + blob(both, 1, 0.25, 3)
    assert TOGETHER not in assign(numbered(13), rows(*vectors), 2)
