"""mychords.net client: a song's lyrics without the chords, found strictly by its title and one of its artists."""

import re
import sys
from html.parser import HTMLParser

import requests
from pydantic import BaseModel

from dzhura_helper_bot.shared.genius import normalise
from dzhura_helper_bot.shared.retry import retry_transient

SITE = "https://mychords.net"
SEARCH = f"{SITE}/uk/ajax/autocomplete"
TIMEOUT = 10  # seconds per request
SONGS = "Пісні"  # the search group of songs; artists and others come in their own groups
_SPLIT = re.compile(r"\s[-–]\s")  # «Artist - Title»
_SECTION = re.compile(r"\|.*\|")  # «|Куплет 1|»


class _Data(BaseModel):
    group: str
    url: str


class _Suggestion(BaseModel):
    value: str
    data: _Data


class _Lines(HTMLParser):
    """The rows of the lyrics block: (class, text without chords, whether it had chords)."""

    def __init__(self) -> None:
        super().__init__()
        self.rows: list[tuple[str, str, bool]] = []
        self._depth = 0  # divs open inside the lyrics block; 0 outside it
        self._chord = 0  # spans open inside a chord
        self._kind = ""
        self._text: list[str] = []
        self._had_chord = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        classes = (dict(attrs).get("class") or "").split()
        if not self._depth:
            if tag == "div" and "w-words__text" in classes:
                self._depth = 1
            return
        if tag == "div":
            self._depth += 1
            if self._depth == 2:
                self._kind, self._text, self._had_chord = (classes[0] if classes else ""), [], False
        elif tag == "span" and (self._chord or "b-accord__symbol" in classes):
            self._chord += 1
            self._had_chord = True

    def handle_endtag(self, tag: str) -> None:
        if not self._depth:
            return
        if tag == "span" and self._chord:
            self._chord -= 1
        elif tag == "div":
            if self._depth == 2:
                self.rows.append((self._kind, " ".join("".join(self._text).split()), self._had_chord))
            self._depth -= 1

    def handle_data(self, data: str) -> None:
        if self._depth >= 2 and not self._chord:
            self._text.append(data)


def page_lyrics(html: str) -> str:
    """The song page's lyrics: chord rows, «|section|» marks and the notes before the first mark dropped."""
    parser = _Lines()
    parser.feed(html)
    lines: list[str] = []
    marked = False
    for kind, text, had_chord in parser.rows:
        if had_chord and (kind == "single-line" or not text):
            continue  # a row of chords only
        if _SECTION.fullmatch(text):
            if not marked:
                lines, marked = [], True  # what came before the first mark is notes («для зручності: +2»)
            continue
        lines.append(text)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


@retry_transient
def _get(url: str, **params: str) -> requests.Response:
    r = requests.get(url, params=params, headers={"X-Requested-With": "XMLHttpRequest"}, timeout=TIMEOUT)
    r.raise_for_status()
    return r


def _find_song(names: list[str], artist_names: list[str], title: str) -> str | None:
    want = normalise(title)
    for query in [*(f"{a} {title}" for a in artist_names), title]:
        for raw in _get(SEARCH, q=query).json()["suggestions"]:
            found = _Suggestion.model_validate(raw)
            parts = _SPLIT.split(found.value, maxsplit=1)
            if found.data.group != SONGS or len(parts) != 2:
                continue
            artist = normalise(parts[0])
            if normalise(parts[1]) == want and any(n in artist for n in names):
                return found.data.url
    return None


def find_lyrics(artist_names: list[str], title: str) -> str | None:
    """The plain lyrics of the song, or None when no song has both this title and one of these artists."""
    names = [n for n in (normalise(a) for a in artist_names) if n]
    if not names:
        return None
    try:
        url = _find_song(names, artist_names, title)
        if url is None:
            return None
        lyrics = page_lyrics(_get(f"{SITE}{url}").text)
    except (requests.RequestException, ValueError, KeyError) as error:
        # The caller falls back to the transcript.
        print(f"mychords: {type(error).__name__} looking up {title!r}", file=sys.stderr)
        return None
    return lyrics or None
