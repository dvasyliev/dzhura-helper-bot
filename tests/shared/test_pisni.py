import json

import pytest
from curl_cffi.requests.exceptions import ConnectionError as CurlConnectionError

from dzhura_helper_bot.shared import pisni
from dzhura_helper_bot.shared.pisni import find_lyrics, page_lyrics

LYRICS = "Комети\nЯ - ти\nТи не лякайся, мала - це просто така гра,\nКомети\nЯ - ти"


def result(href: str, title: str, artist: str) -> str:
    return (
        f'<article class="search-result"> <a href="{href}"> <h2 class="search-result__title">{title}</h2>'
        f' <div class="search-result__sub">{artist} · пісня</div>'
        '<p class="search-result__snippet"><mark>Комети</mark> Я - ти…</p> </a> </article>'
    )


def song_page(name: str, artist: str, text: str) -> str:
    recording = {
        "@context": "https://schema.org",
        "@type": "MusicRecording",
        "name": name,
        "byArtist": {"@type": "MusicGroup", "name": artist},
        "recordingOf": {"@type": "MusicComposition", "lyrics": {"@type": "CreativeWork", "text": text}},
    }
    crumbs = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": []}
    return (
        f'<html><head><script type="application/ld+json">{json.dumps(crumbs)}</script>'
        f'<script type="application/ld+json">{json.dumps(recording, ensure_ascii=False)}</script></head></html>'
    )


Pages = dict[str, str | Exception]


@pytest.fixture
def site(monkeypatch: pytest.MonkeyPatch) -> tuple[Pages, list[str]]:
    """The pages the fake site serves (search pages by query, songs by link) and the queries it was asked."""
    pages: Pages = {}
    asked: list[str] = []

    def get_page(url: str, **params: str) -> str:
        key = params.get("q", url)
        asked.append(key)
        page = pages.get(key, "<html></html>")
        if isinstance(page, Exception):
            raise page
        return page

    monkeypatch.setattr(pisni, "get_page", get_page)
    return pages, asked


def search_page(*results: tuple[str, str, str]) -> str:
    return "<div data-search-page-results>" + "".join(result(*r) for r in results) + "</div>"


def test_page_lyrics_reads_the_recording() -> None:
    assert page_lyrics(song_page("Комети", "DAMNITSKYI", LYRICS)) == ("Комети", "DAMNITSKYI", LYRICS)


def test_page_lyrics_decodes_html_entities() -> None:
    # Перша дискотека: the site's JSON-LD carries «Сліпий Мс кричить &quot;де ваші руки?&quot;»
    text = "Сліпий Мс кричить &quot;де ваші руки?&quot; в мікрофон"
    assert page_lyrics(song_page("Перша дискотека", "Сусіди Стерплять", text)) == (
        "Перша дискотека",
        "Сусіди Стерплять",
        'Сліпий Мс кричить "де ваші руки?" в мікрофон',
    )


def test_page_lyrics_without_a_recording() -> None:
    assert page_lyrics("<html></html>") is None


def test_finds_the_song_of_a_credited_artist(site: tuple[Pages, list[str]]) -> None:
    pages, asked = site
    pages["Damnitskyi Комети"] = search_page(
        ("/tayna/dvi-kometi", "Дві Комети", "TAYNA"),
        ("/other/kometi", "Комети", "Інший"),
        ("/damnitskyi/kometi", "Комети", "DAMNITSKYI"),
    )
    pages[f"{pisni.SITE}/damnitskyi/kometi"] = song_page("Комети", "DAMNITSKYI", LYRICS)
    assert find_lyrics(["Damnitskyi"], "Комети") == LYRICS
    assert asked[0] == "Damnitskyi Комети"


def test_no_song_with_this_title_and_artist(site: tuple[Pages, list[str]]) -> None:
    pages, asked = site
    pages["DAMNITSKYI Комети"] = search_page(
        ("/tayna/dvi-kometi", "Дві Комети", "TAYNA"), ("/o/kometi", "Комети", "Інший")
    )
    assert find_lyrics(["DAMNITSKYI"], "Комети") is None
    assert asked == ["DAMNITSKYI Комети", "Комети"], "then by the title alone"


def test_the_page_of_another_song_is_not_taken(site: tuple[Pages, list[str]]) -> None:
    pages, _ = site
    pages["DAMNITSKYI Комети"] = search_page(("/damnitskyi/kometi", "Комети", "DAMNITSKYI"))
    pages[f"{pisni.SITE}/damnitskyi/kometi"] = song_page("Втома", "DAMNITSKYI", LYRICS)
    assert find_lyrics(["DAMNITSKYI"], "Комети") is None


def test_no_artist_no_search(site: tuple[Pages, list[str]]) -> None:
    assert find_lyrics([" "], "Комети") is None
    assert site[1] == []


def test_unreachable_counts_as_no_lyrics(site: tuple[Pages, list[str]]) -> None:
    site[0]["DAMNITSKYI Комети"] = CurlConnectionError("down")
    assert find_lyrics(["DAMNITSKYI"], "Комети") is None
