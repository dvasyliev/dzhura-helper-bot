"""pisni.in.ua client: a song's lyrics, found strictly by its title and one of its artists."""

import json
import sys
from html import unescape
from html.parser import HTMLParser

from curl_cffi.requests.exceptions import RequestException
from pydantic import BaseModel

from dzhura_helper_bot.shared.genius import normalise
from dzhura_helper_bot.shared.web import get_page

SITE = "https://pisni.in.ua"
SEARCH = f"{SITE}/search"
_KIND = " · "  # «DAMNITSKYI · пісня»: the artist, then the kind of the result


class _Lyrics(BaseModel):
    text: str


class _Composition(BaseModel):
    lyrics: _Lyrics


class _Artist(BaseModel):
    name: str


class _Recording(BaseModel):
    name: str
    byArtist: _Artist  # noqa: N815 - schema.org's field name
    recordingOf: _Composition  # noqa: N815 - schema.org's field name


class _Page(HTMLParser):
    """The search results (link, title, artist) and the page's JSON-LD blocks."""

    def __init__(self) -> None:
        super().__init__()
        self.results: list[tuple[str, str, str]] = []
        self.scripts: list[str] = []
        self._field = ""  # "href", "title", "sub" or "ld" while inside one
        self._href = ""
        self._title: list[str] = []
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        classes = (a.get("class") or "").split()
        if tag == "script" and a.get("type") == "application/ld+json":
            self._field, self._text = "ld", []
        elif tag == "a" and (a.get("href") or "").startswith("/"):
            self._href, self._title = a.get("href") or "", []
        elif "search-result__title" in classes or "search-result__sub" in classes:
            self._field, self._text = classes[0].removeprefix("search-result__"), []

    def handle_endtag(self, tag: str) -> None:
        text = "".join(self._text)
        if self._field == "ld" and tag == "script":
            self.scripts.append(text)
        elif self._field == "title" and tag == "h2":
            self._title = [text]
        elif self._field == "sub" and tag == "div" and self._href and self._title:
            self.results.append((self._href, " ".join(self._title[0].split()), text.split(_KIND)[0].strip()))
        else:
            return
        self._field = ""

    def handle_data(self, data: str) -> None:
        if self._field:
            self._text.append(data)


def _parse(html: str) -> _Page:
    page = _Page()
    page.feed(html)
    return page


def page_lyrics(html: str) -> tuple[str, str, str] | None:
    """The song page's (title, artist, lyrics), from its MusicRecording JSON-LD; None without one."""
    for script in _parse(html).scripts:
        data = json.loads(script)
        if isinstance(data, dict) and data.get("@type") == "MusicRecording":
            recording = _Recording.model_validate(data)
            lyrics = unescape(recording.recordingOf.lyrics.text)  # the site escapes the quotes in it twice
            return recording.name, recording.byArtist.name, lyrics.strip()
    return None


def _matches(names: list[str], want: str, title: str, artist: str) -> bool:
    found = normalise(artist)
    return normalise(title) == want and any(n in found for n in names)


def _find_song(names: list[str], artist_names: list[str], want: str, title: str) -> str | None:
    for query in [*(f"{a} {title}" for a in artist_names), title]:
        for href, found_title, artist in _parse(get_page(SEARCH, q=query)).results:
            if _matches(names, want, found_title, artist):
                return href
    return None


def find_lyrics(artist_names: list[str], title: str) -> str | None:
    """The lyrics of the song, or None when no song has both this title and one of these artists."""
    names = [n for n in (normalise(a) for a in artist_names) if n]
    if not names:
        return None
    want = normalise(title)
    try:
        href = _find_song(names, artist_names, want, title)
        if href is None:
            return None
        song = page_lyrics(get_page(f"{SITE}{href}"))
    except (RequestException, ValueError) as error:  # ValueError: bad JSON or a page pydantic refuses
        # The caller tries the next site.
        print(f"pisni: {type(error).__name__} looking up {title!r}", file=sys.stderr)
        return None
    if song is None or not _matches(names, want, song[0], song[1]):
        return None
    return song[2] or None
