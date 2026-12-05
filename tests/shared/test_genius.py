import json

import pytest
import responses
from curl_cffi.requests.exceptions import HTTPError as CurlHTTPError

from dzhura_helper_bot.shared import genius
from dzhura_helper_bot.shared.genius import find_artists, find_lyrics, normalise, page_lyrics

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


GENIUS_PAGE = (
    '<div data-lyrics-container="true"><div data-exclude-from-selection="true"><span>3 Contributors</span>'
    "<h2>Небо нахилю Lyrics</h2></div>[Приспів]<br/>Я небо нахилю, <a href='/x'><span>вб’ю океан</span></a><br/>"
    "<br/>[Куплет 1]<br/>Мені вже не боляче</div>"
    '<div data-exclude-from-selection="true"><div id="ad"></div></div>'
    '<div data-lyrics-container="true">Тепер зменшився мій чек</div>'
)
SONG_URL = "https://genius.com/Positiff--lyrics"


def site_hit(title: str, artist: str, url: str = SONG_URL) -> dict:
    return {"result": {"title": title, "url": url, "primary_artist_names": artist}}


def site_serves(monkeypatch: pytest.MonkeyPatch, pages: dict[str, str | Exception]) -> list[str]:
    """The fake site: search answers by query, song pages by link; returns what was asked."""
    asked: list[str] = []

    def get_page(url: str, **params: str) -> str:
        key = params.get("q", url)
        asked.append(key)
        page = pages.get(key, json.dumps({"response": {"sections": [{"hits": []}]}}))
        if isinstance(page, Exception):
            raise page
        return page

    monkeypatch.setattr(genius, "get_page", get_page)
    return asked


def search_page(*hits: dict) -> str:
    return json.dumps({"response": {"sections": [{"type": "song", "hits": list(hits)}]}})


def test_page_lyrics_skips_the_header_and_the_ads() -> None:
    assert page_lyrics(GENIUS_PAGE) == (
        "[Приспів]\nЯ небо нахилю, вб’ю океан\n\n[Куплет 1]\nМені вже не боляче\nТепер зменшився мій чек"
    )


def test_find_lyrics_of_a_credited_artist(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = site_serves(
        monkeypatch,
        {
            "POSITIFF Небо нахилю": search_page(
                site_hit("Небо нахилю", "Інший", "https://genius.com/other"), site_hit("Небо нахилю", "POSITIFF")
            ),
            SONG_URL: GENIUS_PAGE,
        },
    )
    assert (find_lyrics(["POSITIFF"], "Небо нахилю") or "").startswith("[Приспів]\nЯ небо нахилю")
    assert asked == ["POSITIFF Небо нахилю", SONG_URL]


def test_find_lyrics_none_without_the_song(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = site_serves(monkeypatch, {"POSITIFF Небо нахилю": search_page(site_hit("Taxi", "POSITIFF"))})
    assert find_lyrics(["POSITIFF"], "Небо нахилю") is None
    assert asked == ["POSITIFF Небо нахилю", "Небо нахилю"]


def test_find_lyrics_none_when_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    site_serves(monkeypatch, {"POSITIFF Небо нахилю": CurlHTTPError("403")})
    assert find_lyrics(["POSITIFF"], "Небо нахилю") is None


def test_find_lyrics_takes_the_next_hit_when_a_page_has_no_lyrics(monkeypatch: pytest.MonkeyPatch) -> None:
    # ШОВКОВИЦЯ: Genius lists the Christmas version first, a page whose lyrics are not released yet
    asked = site_serves(
        monkeypatch,
        {
            "POSITIFF Небо нахилю": search_page(
                site_hit("Небо нахилю (Christmas)", "POSITIFF", "https://genius.com/empty"),
                site_hit("Небо нахилю", "POSITIFF"),
            ),
            "https://genius.com/empty": "<div>no lyrics</div>",
            SONG_URL: GENIUS_PAGE,
        },
    )
    assert (find_lyrics(["POSITIFF"], "Небо нахилю") or "").startswith("[Приспів]")
    assert asked == ["POSITIFF Небо нахилю", "https://genius.com/empty", SONG_URL]
