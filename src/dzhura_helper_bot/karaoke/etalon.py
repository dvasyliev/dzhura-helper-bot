"""Where words are really sung in songs the owner checked by ear: the etalon `check_all` scores each replay against.

Each point is a word's start (or end) the owner named in a complaint, or that a song snapshot test holds. A replay is
scored by how many points the nearest same word in the song lands within 0.15 and 0.3 s of."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from dzhura_helper_bot.karaoke.verify import Problem

NEAR = 0.15  # a word this close to its point is right
FAIR = 0.3  # and this close, close enough to sing along
WINDOW = 3.0  # a same word farther than this is another place of the song
EDGES = ' ,.!?;:()«»"—-'


@dataclass(frozen=True)
class Point:
    song: str  # the song's folder in data/karaoke
    word: str
    at: float  # seconds of the song
    edge: Literal["start", "end"] = "start"


KOMETY = "DAMNITSKYI - Комети"
IKONA = "IVAN LIULENOV - ІКОНА"
TEKHNO = "IVAN LIULENOV, DAMNITSKYI - ТЕХНО"
SHOVKOVYTSIA = "IVAN LIULENOV, DAMNITSKYI - ШОВКОВИЦЯ"
TERESA = "alyona alyona, Jerry Heil - Teresa & Maria"
ONLIFANS = "Шугар, Настя Борщ - Онліфанс"


def _points(song: str, edge: Literal["start", "end"], *marks: tuple[str, float]) -> list[Point]:
    return [Point(song, word, at, edge) for word, at in marks]


POINTS = [
    *_points(KOMETY, "start", ("З", 104.8)),
    *_points(KOMETY, "end", ("Комети", 91.7)),
    *_points(IKONA, "start", ("Я", 118.85), ("Ти", 121.25), ("Яблуко", 123.6), ("Заблукав", 126.05), ("В", 128.4)),
    *_points(IKONA, "start", ("Відпусти", 130.85), ("На", 133.2), ("Ти", 135.62), ("Просто", 140.38)),
    *_points(IKONA, "start", ("Вона", 145.52), ("Не", 148.28), ("Її", 150.7)),
    *_points(IKONA, "start", ("Просто", 168.71), ("Просто", 173.35), ("Просто", 183.28)),
    *_points(TEKHNO, "start", ("А", 3.88), ("А", 10.37), ("Вона", 15.98), ("Зі", 28.35)),
    *_points(TEKHNO, "end", ("танцював", 78.3)),
    *_points(SHOVKOVYTSIA, "start", ("Ой", 0.22), ("Ой", 5.45), ("Ой", 32.42), ("Ой", 38.0), ("Ой", 91.76)),
    *_points(SHOVKOVYTSIA, "start", ("Ой", 97.06), ("Ой", 100.38), ("Ой", 180.75), ("Ой", 182.4)),
    *_points(SHOVKOVYTSIA, "start", ("Рана", 89.96), ("ніяк", 90.3), ("не", 90.82), ("загоїться", 90.98)),
    *_points(SHOVKOVYTSIA, "end", ("Ой", 2.13), ("Ой", 7.58), ("Ой", 34.38), ("Ой", 39.93)),
    *_points(SHOVKOVYTSIA, "end", ("йо-йо-йой", 36.75), ("йо-йо-йой", 42.25), ("йо-йо-йой", 96.25)),
    *_points(SHOVKOVYTSIA, "end", ("йо-йо-йой", 182.25), ("йо-йо-йой", 184.2)),
    *_points(TERESA, "start", ("У-у-у-у-у", 34.1), ("З", 50.92), ("З", 67.8)),
    *_points(ONLIFANS, "start", ("А", 18.28)),
]


def _bare(text: str) -> str:
    return text.strip(EDGES).lower()


def errors(song: str, lines: list[dict], points: Sequence[Point] = POINTS) -> list[tuple[Point, float | None]]:
    """Each point of `song` with how far the nearest same word's edge is from it (None: no such word near it)."""
    found: list[tuple[Point, float | None]] = []
    for point in (p for p in points if p.song == song):
        times = [w[point.edge] for ln in lines for w in ln["words"] if _bare(w["text"]) == _bare(point.word)]
        nearest = min(times, key=lambda t: abs(t - point.at), default=None)
        error = None if nearest is None else round(nearest - point.at, 2)
        found.append((point, None if error is None or abs(error) > WINDOW else error))
    return found


def off(found: list[tuple[Point, float | None]]) -> list[Problem]:
    """The points over `NEAR` from their word, as problems `check_all` lists and compares between runs."""
    return [
        Problem("etalon", p.at, f"«{p.word}» {p.edge} {'not found' if e is None else f'{e:+.2f} s'}")
        for p, e in found
        if e is None or abs(e) > NEAR
    ]


def score(found: list[float | None]) -> str:
    def within(limit: float) -> int:
        return sum(e is not None and abs(e) <= limit for e in found)

    n = len(found)
    return f"etalon: {within(NEAR)}/{n} within {NEAR} s, {within(FAIR)}/{n} within {FAIR} s"
