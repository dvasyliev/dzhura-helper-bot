"""Who sings each lyric line: the number of performers from the clip's metadata, the split by voice."""

import json
import os
import re
import sys
from collections.abc import Callable

import numpy as np
from sklearn.cluster import AgglomerativeClustering
from sklearn.metrics import silhouette_score

from dzhura_helper_bot.karaoke.lyrics import split_title
from dzhura_helper_bot.karaoke.voice import line_embedder
from dzhura_helper_bot.shared.genius import find_artists

MAX_SINGERS = 4  # the subtitles' palette
TOGETHER = MAX_SINGERS  # the singer of a line two voices sing at once: its own colour, after the singers'
MIN_LINE = 1.0  # seconds; a shorter line says too little about the voice
# The cosine silhouette under which a split is one voice cut in parts, not singers: one colour. The songs' scores at
# the best number of voices (2 up to the credited count): Небо нахилю k=2 0.531, k=3 0.339, k=4 0.317 (credited 3 or
# 4 singers, now 2 colours); real duets ШОВКОВИЦЯ 0.340, ТЕХНО 0.399, Jerry Heil – З якого ти поверху неба 0.761;
# Зловживай 0.536, Сексуальна 0.913.
# A rough guess: it rests on two real duets, with a thin margin (0.340 for the weakest real duet).
# If a real duet comes out in one colour, recalibrate it on more songs.
SEPARATION = 0.33
# Lines two voices sing are told only where the voices split this clearly (the silhouette above): a man and a woman.
# Where they are alike (ТЕХНО 0.40, Атата 0.54) every line is near both voices. З якого ти поверху неба 0.76,
# Teresa & Maria 0.73, Онліфанс 0.71, Сексуальна 0.91.
CLEAR = 0.7
# Then a line this close (cosine) to a second voice's mean is sung by both. З якого ти поверху неба: its 2:14 line and
# the last chorus 0.52-0.74, its solo lines at most 0.45; Онліфанс's solo lines at most 0.46, Сексуальна's 0.40.
BOTH = 0.5
# Sung sounds with no words («ла-ла», «у-у», «oh»): any voice sings them alike, so they take a neighbour's singer.
_VOCALIZATION = re.compile(r"(?:ой|у|а|ла|на|е|о|oh|o|a|e|u|la|na)(?:-(?:ой|у|а|ла|на|е|о|oh|o|a|e|u|la|na))*")

_CREDIT = re.compile(r"^\s*([^:]+?)\s*:\s*(.+)$")
_NOT_LEAD = re.compile(r"backing|background|additional", re.I)
_ROLE_SEPARATORS = re.compile(r"\s*,\s*")
_NAME_SEPARATORS = re.compile(r"\s*(?:,|&|\band\b)\s*", re.I)
_ARTIST_SEPARATORS = re.compile(r"\s*(?:,|&|\sx\s|\bfeat\.|\bft\.|\bfeaturing\b)\s*", re.I)
# The separators that always part two artists: «&» may be inside one band's name («Mumford & Sons»).
_SURE_SEPARATORS = re.compile(r"\s*(?:,|\sx\s|\bfeat\.|\bft\.|\bfeaturing\b)\s*", re.I)


def _split(text: str, separators: re.Pattern[str]) -> list[str]:
    return [n for n in (p.strip() for p in separators.split(text)) if n]


def credits(description: str) -> dict[str, set[str]]:
    """Every description line «Role, Role: Name, Name» (some distributors write them) → each name's lower-case roles."""
    found: dict[str, set[str]] = {}
    for line in description.splitlines():
        m = _CREDIT.match(line)
        if m:
            roles = {r.lower() for r in _split(m.group(1), _ROLE_SEPARATORS)}
            for name in _split(m.group(2), _NAME_SEPARATORS):
                found.setdefault(name, set()).update(roles)
    return found


def _sings(roles: set[str]) -> bool:
    return any("vocalist" in r and not _NOT_LEAD.search(r) for r in roles)


def vocalists(description: str) -> list[str]:
    """The names credited as a vocalist (backing vocals left out), whatever other roles they have."""
    return [name for name, roles in credits(description).items() if _sings(roles)]


def artist_names(artist: str) -> list[str]:
    """«A, B & C», «A feat. B», «A x B» → the names."""
    return _split(artist, _ARTIST_SEPARATORS)


def singer_count(meta: dict, token: str | None, find: Callable[..., list[str] | None] = find_artists) -> int:
    """How many performers sing: the credited vocalists, else Genius; 1 when neither says (one colour); 1..4."""
    description = meta.get("description", "")  # an older meta.json has no description
    found = vocalists(description)
    if not found and token:
        split = split_title(meta.get("title") or "")
        artist = meta.get("artist") or (split[0] if split else "")
        track = meta.get("track") or (split[1] if split else "")
        # A name credited only with other roles (producer, mixing...) is no singer.
        credited = credits(description)
        names = [n for n in artist_names(artist) if n not in credited or _sings(credited[n])]
        if names and track:
            # The whole name too: «Mumford & Sons» is one band on Genius, not two names.
            found = find(token, [artist, *names] if len(names) > 1 else names, track) or []
            # Genius files some duets under one joint artist («A & B»), so it never counts fewer than the sure names.
            if found:
                sure = [n for n in _split(artist, _SURE_SEPARATORS) if n in names]
                found = max(found, sure, key=len)
    return max(1, min(MAX_SINGERS, len(found)))


def is_vocalization(line: dict) -> bool:
    """Whether every word of the line is a sung sound with no meaning."""
    words = [re.sub(r"[^\w-]", "", w["text"].lower()).strip("-") for w in line["words"]]
    return all(_VOCALIZATION.fullmatch(w) for w in words if w)


def clusterable(line: dict) -> bool:
    """Whether the line's voice is worth comparing: words with meaning, sung for at least a second."""
    span = line["words"][-1]["end"] - line["words"][0]["start"]
    return span >= MIN_LINE and not is_vocalization(line)


def _nearest(lines: list[dict], i: int, labelled: list[int]) -> int:
    """The labelled line closest in time to line i; the earlier one on a tie."""

    def start(k: int) -> float:
        return lines[k]["words"][0]["start"]

    def end(k: int) -> float:
        return lines[k]["words"][-1]["end"]

    def gap(j: int) -> float:
        return max(start(j) - end(i), start(i) - end(j), 0.0)

    return min(labelled, key=lambda j: (gap(j), j > i))


def refine(vectors: np.ndarray, labels: np.ndarray, k: int) -> np.ndarray:
    """Each line moved to the voice whose mean it is closest to, until none moves; a move that empties a voice is not made.

    Ward merges whole groups, so a short part of one singer (alyona's lines in a sung intro) can stay with the other's.
    """
    for _ in range(10):
        means = np.stack([vectors[labels == j].mean(axis=0) for j in range(k)])
        moved = np.argmax(vectors @ means.T, axis=1)
        if (moved == labels).all() or len(set(moved.tolist())) < k:
            break
        labels = moved
    return labels


def together(vectors: np.ndarray, labels: np.ndarray, k: int) -> np.ndarray:
    """Which lines two voices sing: near a second voice's mean, the means taken from the solo lines only."""
    both = np.zeros(len(labels), bool)
    for _ in range(10):
        means = np.stack([vectors[(labels == j) & ~both].mean(axis=0) for j in range(k)])
        means /= np.linalg.norm(means, axis=1, keepdims=True)
        found = np.sort(vectors @ means.T, axis=1)[:, -2] >= BOTH
        if (found == both).all() or any(((labels == j) & ~found).sum() == 0 for j in range(k)):
            break
        both = found
    return both


def _cluster(vectors: np.ndarray, n: int) -> np.ndarray:
    return refine(vectors, AgglomerativeClustering(n_clusters=n, linkage="ward").fit_predict(vectors), n)


def assign(lines: list[dict], embed: Callable[[list[dict]], np.ndarray], k: int) -> list[int]:
    """The singer of each line, numbered in order of first appearance; `embed` gets only the clusterable lines.
    `k` is the most singers the credits allow: it keeps the number of voices (2..k) that split most clearly, and
    all 0 when even that split is not clear."""
    picked = [i for i, ln in enumerate(lines) if clusterable(ln)]
    if k < 2 or len(picked) < k:
        return [0] * len(lines)
    vectors = embed([lines[i] for i in picked])
    vectors = vectors / np.linalg.norm(vectors, axis=1, keepdims=True)
    both = np.zeros(len(picked), bool)
    if len(picked) == k:  # a line per voice: the score is undefined (sklearn needs fewer voices than lines)
        labels = _cluster(vectors, k)
    else:
        splits = [_cluster(vectors, n) for n in range(2, k + 1)]
        scores = [silhouette_score(vectors, labels, metric="cosine") for labels in splits]
        best = scores.index(max(scores))  # a tie goes to the fewer voices
        if scores[best] < SEPARATION:
            return [0] * len(lines)
        labels = splits[best]
        if scores[best] >= CLEAR:
            both = together(vectors, labels, best + 2)
    order: dict[int, int] = {}
    singer = {
        i: TOGETHER if two else order.setdefault(int(label), len(order))
        for i, label, two in zip(picked, labels, both, strict=True)
    }
    return [singer[i] if i in singer else singer[_nearest(lines, i, picked)] for i in range(len(lines))]


def mark_singers(work: str, vocals_wav: str, aligned: list[dict], meta: dict, token: str | None) -> bool:
    """Sets each aligned line's `singer` and keeps the split in singers.json; on any failure every line is singer 0
    and it returns False."""
    try:
        k = singer_count(meta, token)
        found = assign(aligned, line_embedder(vocals_wav), k) if k > 1 else [0] * len(aligned)
    except Exception as error:  # noqa: BLE001  # the colours are optional: the video is made in one colour
        print(f"singers: {type(error).__name__}: {error}", file=sys.stderr)
        found = [0] * len(aligned)
        made = False
    else:
        with open(os.path.join(work, "singers.json"), "w", encoding="utf-8") as f:
            json.dump({"count": k, "lines": found}, f)
        made = True
    for ln, singer in zip(aligned, found, strict=True):
        ln["singer"] = singer
    return made
