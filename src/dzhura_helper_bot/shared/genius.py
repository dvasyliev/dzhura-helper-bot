"""Genius API client: who sings a song (the primary and featured artists), found strictly by its title and one of its artists."""

import re
import sys

import requests
from pydantic import BaseModel
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_random_exponential

API = "https://api.genius.com"
TIMEOUT = 10  # seconds per request
ARTIST_PAGES = 3  # pages of 50 of the artist's songs read when search misses the song
TRANSIENT = {429, 502, 503, 504}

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


def _transient(error: BaseException) -> bool:
    if isinstance(error, requests.HTTPError):
        return error.response is not None and error.response.status_code in TRANSIENT
    return isinstance(error, (requests.Timeout, requests.ConnectionError))


@retry(
    retry=retry_if_exception(_transient),
    stop=stop_after_attempt(3),
    wait=wait_random_exponential(multiplier=0.5, max=5),
    reraise=True,
)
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
