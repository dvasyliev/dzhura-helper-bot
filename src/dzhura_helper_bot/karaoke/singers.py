"""Who sings each lyric line: the number of performers from the clip's metadata, the split by voice."""

import re
from collections.abc import Callable

from dzhura_helper_bot.karaoke.lyrics import split_title
from dzhura_helper_bot.shared.genius import find_artists

MAX_SINGERS = 4  # the subtitles' palette

_VOCALIST = re.compile(r"^\s*vocalists?\s*:(.*)$", re.I)
_NOT_LEAD = re.compile(r"backing|background|additional", re.I)
_NAME_SEPARATORS = re.compile(r"\s*(?:,|&|\band\b)\s*", re.I)
_ARTIST_SEPARATORS = re.compile(r"\s*(?:,|&|\sx\s|\bfeat\.|\bft\.|\bfeaturing\b)\s*", re.I)


def _split(text: str, separators: re.Pattern[str]) -> list[str]:
    return [n for n in (p.strip() for p in separators.split(text)) if n]


def vocalists(description: str) -> list[str]:
    """The names on the description's «Vocalist:» lines (some distributors write them), backing vocals left out."""
    names: list[str] = []
    for line in description.splitlines():
        m = _VOCALIST.match(line)
        if m and not _NOT_LEAD.search(line):
            names += [n for n in _split(m.group(1), _NAME_SEPARATORS) if n not in names]
    return names


def artist_names(artist: str) -> list[str]:
    """«A, B & C», «A feat. B», «A x B» → the names."""
    return _split(artist, _ARTIST_SEPARATORS)


def singer_count(meta: dict, token: str | None, find: Callable[..., list[str] | None] = find_artists) -> int:
    """How many performers sing: the description's vocalists, else Genius, else the names in the title; 1..4."""
    split = split_title(meta.get("title") or "")
    artist = meta.get("artist") or (split[0] if split else "")
    track = meta.get("track") or (split[1] if split else "")
    names = artist_names(artist)
    found = vocalists(meta.get("description", ""))  # an older meta.json has no description
    if not found and token and names and track:
        found = find(token, names, track) or []
    return max(1, min(MAX_SINGERS, len(found or names)))
