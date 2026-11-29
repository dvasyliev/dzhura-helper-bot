import responses

from dzhura_helper_bot.shared import genius
from dzhura_helper_bot.shared.genius import find_artists, normalise

SEARCH = f"{genius.API}/search"


def hit(song_id: int, title: str, artist: str, artist_id: int = 1) -> dict:
    return {
        "type": "song",
        "result": {"id": song_id, "title": title, "primary_artist": {"id": artist_id, "name": artist}},
    }


def search_returns(*hits: dict) -> None:
    responses.get(SEARCH, json={"response": {"hits": list(hits)}})


def song_returns(song_id: int, primary: str, featured: list[str]) -> None:
    responses.get(
        f"{genius.API}/songs/{song_id}",
        json={
            "response": {
                "song": {
                    "primary_artist": {"id": 1, "name": primary},
                    "featured_artists": [{"id": 2 + i, "name": n} for i, n in enumerate(featured)],
                }
            }
        },
    )


def test_normalise() -> None:
    assert normalise("Покохай мене (Love me)") == normalise("ПОКОХАЙ МЕНЕ")
    assert normalise("Шугар") == normalise("Shugar")
    assert normalise("The Beatles") == normalise("beatles")


@responses.activate
def test_finds_primary_and_featured() -> None:
    search_returns(hit(1, "MEOW", "Jerry Heil"))
    song_returns(1, "Jerry Heil", ["Baby Lasagna"])
    assert find_artists("t", ["Jerry Heil", "Baby Lasagna"], "MEOW") == ["Jerry Heil", "Baby Lasagna"]


@responses.activate
def test_sends_bearer_token() -> None:
    search_returns(hit(1, "B", "A"))
    song_returns(1, "A", [])
    find_artists("secret", ["A"], "B")
    assert responses.calls[0].request.headers["Authorization"] == "Bearer secret"


@responses.activate
def test_wrong_artist_is_no_match() -> None:
    search_returns(hit(5, "Лелека", "Other Artist", artist_id=9))
    assert find_artists("t", ["MamaRika", "YAKTAK"], "Лелека") is None


@responses.activate
def test_cyrillic_and_latin_names_match() -> None:
    search_returns(hit(3, "Онліфанс", "Шугар"))
    song_returns(3, "Шугар", ["Настя Борщ"])
    assert find_artists("t", ["Shugar"], "Онліфанс") == ["Шугар", "Настя Борщ"]


@responses.activate
def test_found_in_artist_songs_when_search_misses() -> None:
    search_returns(hit(8, "Інша пісня", "YAKTAK", artist_id=7))
    responses.get(
        f"{genius.API}/artists/7/songs",
        json={
            "response": {
                "songs": [{"id": 4, "title": "Чекає вдома", "primary_artist": {"id": 7, "name": "YAKTAK"}}],
                "next_page": None,
            }
        },
    )
    song_returns(4, "YAKTAK", ["DOVI"])
    assert find_artists("t", ["YAKTAK", "DOVI"], "Чекає вдома") == ["YAKTAK", "DOVI"]


@responses.activate
def test_server_error_is_none() -> None:
    responses.get(SEARCH, status=503)
    assert find_artists("t", ["A"], "B") is None
