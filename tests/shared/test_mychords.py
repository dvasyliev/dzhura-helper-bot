import requests
import responses

from dzhura_helper_bot.shared import mychords
from dzhura_helper_bot.shared.mychords import find_lyrics, page_lyrics

SONG_URL = "/uk/damnitskyi/249244-damnitskyi-kometi.html"


def chord(name: str) -> str:
    return f'<span class="b-accord__symbol">{name}</span>'


def pline(chords: str, words: str) -> str:
    return f'<div class="pline"><div class="c-subline"><span class="subline">{chords}</span><span class="subline">{words}</span></div></div>'


BLANK = "<div>&nbsp;</div>"
PAGE = (
    '<html><body><div class="b-words__centering"><div class="w-words__text" itemprop="text">'
    '<div class="single-line">для зручності: &quot;+2&quot;</div>'
    + BLANK
    + f'<div class="single-line">вся пісня: {chord("Cm")} {chord("C")}</div>'
    + BLANK
    + '<div class="single-line">|<span class="b-lr-section">Куплет</span> <span class="b-lr-section">1</span>|</div>'
    + pline(f"{chord('Cm')}   {chord('C')}", "Комети. Я — ти. ")
    + pline(chord("Cm"), "Ти не лякайся, мала — це просто така гра,")
    + BLANK
    + '<div class="single-line">|<span class="b-lr-section">Приспів</span>|</div>'
    + '<div class="single-line">На твоїй планеті ніч</div>'
    + "</div></div>"
    '<div class="b-related"><a href="/x.html">DAMNITSKYI - ВТОМА</a></div></body></html>'
)


def search_returns(*suggestions: tuple[str, str, str]) -> None:
    responses.get(
        mychords.SEARCH,
        json={"suggestions": [{"value": v, "data": {"group": g, "url": u}} for v, g, u in suggestions]},
    )


def test_page_lyrics_drops_chords_sections_and_notes() -> None:
    assert page_lyrics(PAGE) == ("Комети. Я — ти.\nТи не лякайся, мала — це просто така гра,\n\nНа твоїй планеті ніч")


def test_page_lyrics_keeps_everything_without_sections() -> None:
    page = '<div class="w-words__text"><div class="single-line">Раз</div>' + BLANK + pline("", "Два") + "</div>"
    assert page_lyrics(page) == "Раз\n\nДва"


@responses.activate
def test_finds_the_song_of_a_credited_artist() -> None:
    search_returns(
        ("Інший - КОМЕТИ", "Пісні", "/uk/other.html"),
        ("DAMNITSKYI", "Виконавці", "/uk/damnitskyi"),
        ("DAMNITSKYI - КОМЕТИ", "Пісні", SONG_URL),
    )
    responses.get(f"{mychords.SITE}{SONG_URL}", body=PAGE)
    assert find_lyrics(["Damnitskyi"], "Комети") == page_lyrics(PAGE)


@responses.activate
def test_none_when_no_song_has_this_artist_and_title() -> None:
    search_returns(("Інший - КОМЕТИ", "Пісні", "/uk/other.html"), ("DAMNITSKYI - ВТОМА", "Пісні", "/uk/v.html"))
    assert find_lyrics(["DAMNITSKYI"], "Комети") is None


@responses.activate
def test_none_when_unreachable() -> None:
    responses.get(mychords.SEARCH, body=requests.ConnectionError("down"))
    assert find_lyrics(["DAMNITSKYI"], "Комети") is None


@responses.activate
def test_retries_a_busy_site() -> None:
    responses.get(mychords.SEARCH, status=503)
    search_returns(("DAMNITSKYI – Комети", "Пісні", SONG_URL))
    responses.get(f"{mychords.SITE}{SONG_URL}", body=PAGE)
    assert find_lyrics(["DAMNITSKYI"], "Комети") == page_lyrics(PAGE)
