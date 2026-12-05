"""Genius client: who sings a song (the primary and featured artists, from the API) and its lyrics (from the site),
found strictly by its title and one of its artists."""

import json
import re
import sys
from collections.abc import Iterator
from html.parser import HTMLParser

import requests
from curl_cffi.requests.exceptions import RequestException
from pydantic import BaseModel

from dzhura_helper_bot.shared.retry import retry_transient
from dzhura_helper_bot.shared.web import get_page

API = "https://api.genius.com"
SITE_SEARCH = "https://genius.com/api/search/song"  # the site's own search: needs no token
TIMEOUT = 10  # seconds per request
ARTIST_PAGES = 3  # pages of 50 of the artist's songs read when search misses the song

# Ukrainian and Russian letters to Latin, so «Шугар» and «Shugar» compare equal.
_LATIN = dict(
    zip(
        "абвгґдеєжзиіїйклмнопрстуфхцчшщьюяыэё",
        "a b v h g d e ie zh z y i i i k l m n o p r s t u f kh ts ch sh shch _ iu ia y e e".split(" "),
        strict=True,
    )
)


class Artist(BaseModel):
    id: int
    name: str


class Song(BaseModel):
    id: int
    title: str
    primary_artist: Artist


class SongDetail(BaseModel):
    primary_artist: Artist
    featured_artists: list[Artist] = []


def normalise(name: str) -> str:
    """Lowercase Latin letters and digits only: brackets («(Love me)»), «the», punctuation and spaces dropped."""
    s = re.sub(r"\(.*?\)|\[.*?\]", " ", name.lower())
    s = re.sub(r"^the\s+", "", s.strip())
    s = "".join(_LATIN.get(c, c) for c in s).replace("_", "")
    # «г» is written both g and h in Latin (Shugar, Oleh): both become h.
    return re.sub(r"[^a-z0-9]", "", s).replace("g", "h")


@retry_transient
def _get(token: str, path: str, **params: str | int) -> dict:
    r = requests.get(f"{API}{path}", params=params, headers={"Authorization": f"Bearer {token}"}, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()["response"]


def _search(token: str, query: str) -> list[Song]:
    hits = _get(token, "/search", q=query)["hits"]
    return [Song.model_validate(h["result"]) for h in hits if h.get("type") == "song"]


def _same_title(found: str, title: str) -> bool:
    return normalise(found) == normalise(title)


def _find_song(token: str, names: set[str], artist_names: list[str], title: str) -> int | None:
    artist_ids: list[int] = []
    for query in [*(f"{a} {title}" for a in artist_names), title]:
        for song in _search(token, query):
            if normalise(song.primary_artist.name) not in names:
                continue
            if _same_title(song.title, title):
                return song.id
            if song.primary_artist.id not in artist_ids:
                artist_ids.append(song.primary_artist.id)
    for artist_id in artist_ids:
        for page in range(1, ARTIST_PAGES + 1):
            found = _get(token, f"/artists/{artist_id}/songs", per_page=50, page=page, sort="title")
            for raw in found["songs"]:
                song = Song.model_validate(raw)
                if _same_title(song.title, title):
                    return song.id
            if not found.get("next_page"):
                break
    return None


def find_artists(token: str, artist_names: list[str], title: str) -> list[str] | None:
    """[primary, *featured] names of the song, or None when no hit has both this title and one of these artists."""
    names = {normalise(a) for a in artist_names}
    try:
        song_id = _find_song(token, names, artist_names, title)
        if song_id is None:
            return None
        song = SongDetail.model_validate(_get(token, f"/songs/{song_id}")["song"])
    except (requests.RequestException, ValueError, KeyError) as error:
        # The caller falls back to the names in the title; the token is never in the message.
        print(f"genius: {type(error).__name__} looking up {title!r}", file=sys.stderr)
        return None
    return [song.primary_artist.name, *(a.name for a in song.featured_artists)]


class _SiteSong(BaseModel):
    title: str
    url: str
    primary_artist_names: str


class _Lyrics(HTMLParser):
    """The text of the page's lyrics blocks: <br> as a new line, the parts marked to leave out of a copy skipped."""

    def __init__(self) -> None:
        super().__init__()
        self.blocks: list[str] = []
        self._depth = 0  # divs open inside a lyrics block; 0 outside it
        self._skip = 0  # the depth of a left-out part, 0 outside one
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        if not self._depth:
            if tag == "div" and a.get("data-lyrics-container") == "true":
                self._depth, self._text = 1, []
            return
        if tag == "div":
            self._depth += 1
            if not self._skip and a.get("data-exclude-from-selection") == "true":
                self._skip = self._depth
        elif tag == "br" and not self._skip:
            self._text.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if not self._depth or tag != "div":
            return
        if self._skip == self._depth:
            self._skip = 0
        self._depth -= 1
        if not self._depth:
            self.blocks.append("".join(self._text).strip())

    def handle_data(self, data: str) -> None:
        if self._depth and not self._skip:
            self._text.append(data)


def page_lyrics(html: str) -> str:
    """The lyrics on a Genius song page, «[Приспів]» marks and all."""
    parser = _Lyrics()
    parser.feed(html)
    return "\n".join(b for b in parser.blocks if b)


def _site_songs(names: list[str], artist_names: list[str], title: str) -> Iterator[str]:
    """The page of every hit with this title and one of these artists, in the order the site lists them."""
    want = normalise(title)
    for query in [*(f"{a} {title}" for a in artist_names), title]:
        for section in json.loads(get_page(SITE_SEARCH, q=query))["response"]["sections"]:
            for hit in section["hits"]:
                song = _SiteSong.model_validate(hit["result"])
                artist = normalise(song.primary_artist_names)
                if normalise(song.title) == want and any(n in artist for n in names):
                    yield song.url


def find_lyrics(artist_names: list[str], title: str) -> str | None:
    """The lyrics of the song from the Genius site, with its «[Приспів: A & B]» marks, or None when no song has both
    this title and one of these artists, or none of those pages has lyrics yet."""
    names = [n for n in (normalise(a) for a in artist_names) if n]
    if not names:
        return None
    try:
        for url in _site_songs(names, artist_names, title):
            lyrics = page_lyrics(get_page(url))
            if lyrics:
                return lyrics
    except (RequestException, ValueError, KeyError) as error:
        # The caller tries the next site.
        print(f"genius: {type(error).__name__} looking up lyrics of {title!r}", file=sys.stderr)
    return None
