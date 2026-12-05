"""Song lyrics: LRCLIB lookup, picking the right version, and checking it matches what is sung."""

import difflib
import os
import re
import sys
from typing import TypedDict

import requests

from dzhura_helper_bot.karaoke.repeats import is_label, strip_end_mark

LRCLIB = "https://lrclib.net/api/search"
DURATION_TOLERANCE = 10.0
# Share of lyrics words heard in the Whisper transcript below which the lyrics are taken as another song or version.
MATCH_THRESHOLD = 0.37  # measured: right lyrics 0.59 (uk), 0.75 (ru), 0.98 (en); UA lyrics on the RU clip 0.15
SHORT = 0.3  # measured: right lyrics have 0.75-2.75 of the words heard, a stub 0.03
UNHEARD = 0.5  # measured on Комети: the spoken dialogue around the song 0.00-0.33, the sung edge lines 1.00
# Genius's bold and italic marks, which the owner's pasted text keeps: they say who sings a line (singer_labels)
STYLE_MARK = re.compile(r"</?[bi]>", re.I)


class Line(TypedDict):
    text: str
    lrc_start: float | None


def parse_lrc(lrc: str) -> list[Line]:
    """Timed lines in time order; «[00:10.00][01:20.00] text» repeats the line at each stamp."""
    lines: list[Line] = []
    for m in re.finditer(r"^((?:\[\d+:\d+(?:\.\d+)?\])+)[ \t]*(.*)$", lrc, re.M):
        text = m.group(2).strip()
        for minutes, seconds in re.findall(r"\[(\d+):(\d+(?:\.\d+)?)\]", m.group(1)):
            if text:
                lines.append({"text": text, "lrc_start": round(int(minutes) * 60 + float(seconds), 3)})
    return sorted(lines, key=lambda line: line["lrc_start"] or 0.0)  # always set for LRC lines


def parse_plain(text: str) -> list[Line]:
    """Lyrics typed or pasted by the owner: one line per line; labels like «[Приспів]», «Куплет 2:», tab rows, repeat markers, numbering and bold or italic marks are dropped."""
    lines: list[Line] = []
    for raw in text.splitlines():
        line = re.sub(r"^\s*\d+[.)]\s*", "", STYLE_MARK.sub("", raw)).strip()
        if line and not is_label(line):
            lines.append({"text": strip_end_mark(line), "lrc_start": None})
    return lines


OWN_LYRICS = "lyrics.txt"


def own_lyrics(work_dir: str, lyrics_text: str | None) -> str | None:
    """Lyrics the owner sent; kept in the song's folder (and editable there) for later runs."""
    path = os.path.join(work_dir, OWN_LYRICS)
    if lyrics_text:
        with open(path, "w", encoding="utf-8") as f:
            f.write(lyrics_text)
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        return f.read()


def text_language(text: str) -> str | None:
    lower = text.lower()
    if re.search(r"[іїєґ]", lower):
        return "uk"
    if re.search(r"[ыэъё]", lower):
        return "ru"
    latin = len(re.findall(r"[a-z]", lower))
    cyrillic = len(re.findall(r"[а-я]", lower))
    return "en" if latin > cyrillic else None


def split_title(video_title: str) -> tuple[str, str] | None:
    """«Artist – Title (Official Video)» → ("Artist", "Title")."""
    title = re.sub(r"[(\[].*?[)\]]", "", video_title.split("|")[0])
    parts = re.split(r"\s+[-–—]\s+", title, maxsplit=1)
    if len(parts) != 2:
        return None
    artist, song = (p.strip() for p in parts)
    return (artist, song) if artist and song else None


def search(artist: str, title: str) -> list[dict] | None:
    """LRCLIB results for this exact artist and title; None when it is unreachable, [] when it has none."""
    return _lrclib({"track_name": title, "artist_name": artist})


def search_text(query: str) -> list[dict] | None:
    """LRCLIB results for free text: finds a song filed under another spelling of the artist or with a suffix in its title."""
    return _lrclib({"q": query})


def _lrclib(params: dict[str, str]) -> list[dict] | None:
    """None when LRCLIB is unreachable (no connection, a timeout, a 429 or a 5xx), [] when it has none."""
    try:
        res = requests.get(
            LRCLIB,
            params=params,
            headers={"User-Agent": "dzhura-helper-bot karaoke (personal)"},
            timeout=10,
        )
        res.raise_for_status()
        return res.json()
    except requests.RequestException as error:
        print(f"LRCLIB: {error}", file=sys.stderr)
        status = error.response.status_code if error.response is not None else None
        return [] if status is not None and status < 500 and status != 429 else None


def bare_track(track: str) -> str:
    """The song's name without what YouTube adds after it: «Ода нашей любви  оригинальная версия - пианино» → «Ода нашей любви»."""
    return re.split(r"\s{2,}|\s[-–—|]\s|[(\[]", track)[0].strip()


LATIN = str.maketrans(
    {
        **dict(zip("абвгґдезиіїйклмнопрстуфцыэ", "abvggdeziiiiklmnoprstufcye", strict=True)),
        **{"є": "e", "ё": "e", "ж": "zh", "х": "kh", "ч": "ch", "ш": "sh", "щ": "sch", "ю": "yu", "я": "ya"},
        **{"ь": "", "ъ": ""},
    }
)


def _name(artist: str) -> str:
    """«Vova Zi Lvova», «VovaZiLvova» and «Вова зі Львова» all give «vovazilvova»."""
    return re.sub(r"[^a-z0-9]", "", artist.lower().translate(LATIN))


def same_artist(found: str, credited: list[str]) -> bool:
    """Whether LRCLIB's artist is one of the credited ones («A ft. B», «A, B», «A & B»), however it is spelled."""
    names = {
        _name(part)
        for artists in credited
        for part in re.split(r",|&|\b(?:ft|feat|featuring)\b\.?|\s(?:x|і|и|and)\s", artists, flags=re.I)
    }
    return _name(found) in names - {""}


def pick(results: list[dict], language: str | None, duration: float) -> dict | None:
    """The result in `language` (any, when None) closest in duration (within ±10 s), synced lyrics first."""
    fitting = [
        r
        for r in results
        if (language is None or text_language(r.get("plainLyrics") or r.get("syncedLyrics") or "") == language)
        and r.get("duration") is not None
        and abs(r["duration"] - duration) <= DURATION_TOLERANCE
    ]
    fitting.sort(key=lambda r: (not r.get("syncedLyrics"), abs(r["duration"] - duration)))
    return fitting[0] if fitting else None


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[^\W\d_]+", text.lower()) if len(w) >= 3}


def match_score(lyrics: str, transcript: str) -> float:
    words = _words(lyrics)
    return len(words & _words(transcript)) / len(words) if words else 0.0


def drop_unheard_edges(lines: list[Line], transcript: str) -> list[Line]:
    """The lines without those at the start and the end whose words were mostly not heard: a dialogue or a note that
    the lyrics site has and the recording does not. Lines inside stay, as a misheard sung line scores low too; a line
    with no word to compare stops the trim, and a text with nothing heard at all is kept as it is."""
    heard = _words(transcript)

    def unheard(line: Line) -> bool:
        words = _words(line["text"])
        return bool(words) and len(words & heard) / len(words) < UNHEARD

    start = next((i for i, ln in enumerate(lines) if not unheard(ln)), None)
    if start is None:
        return lines
    end = next(i for i in range(len(lines), start, -1) if not unheard(lines[i - 1]))
    return lines[start:end]


def too_short(lyrics: str, transcript: str) -> bool:
    """Lyrics with far fewer words than were heard: a stub of the song (a chorus only), which match_score passes."""
    return len(re.findall(r"[^\W\d_]+", lyrics)) < SHORT * len(re.findall(r"[^\W\d_]+", transcript))


def coverage(lines: list[Line], heard: str) -> float:
    """0..1: the share of the words heard that the lines have, in order. A repeat the singer sings and Whisper drops
    costs a text nothing here, as it does in closeness, so a text that writes the repeats out is not judged worse."""
    words = [re.findall(r"[^\W\d_]+", text.lower()) for text in (" ".join(ln["text"] for ln in lines), heard)]
    if not words[1]:
        return 0.0
    matcher = difflib.SequenceMatcher(None, words[0], words[1], autojunk=False)
    return sum(block.size for block in matcher.get_matching_blocks()) / len(words[1])


def closeness(lines: list[Line], heard: str) -> float:
    """0..1: how alike the words of the lines are to the words that were heard, in order, so a text that writes out a
    repeat the singer sings scores higher than one that leaves it out."""
    words = [re.findall(r"[^\W\d_]+", text.lower()) for text in (" ".join(ln["text"] for ln in lines), heard)]
    return difflib.SequenceMatcher(None, words[0], words[1], autojunk=False).ratio()
