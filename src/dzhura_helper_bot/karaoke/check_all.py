"""Replays the timing, ad-lib and syllable rounds on every cached karaoke song in a scratch copy and lists what the checks find.

`--save <file>` keeps the result; `--compare <file>` prints only the songs whose problems changed against a saved run.
Song folders are never written: no download, separation, render or upload."""

import argparse
import json
import os
import tempfile
from collections import Counter
from collections.abc import Callable
from pathlib import Path

from dzhura_helper_bot.karaoke.countin import delay
from dzhura_helper_bot.karaoke.etalon import errors, off, score
from dzhura_helper_bot.karaoke.frame import wide_size
from dzhura_helper_bot.karaoke.karaoke import adlib_round, timing_round
from dzhura_helper_bot.karaoke.backing import split_backing
from dzhura_helper_bot.karaoke.subtitles import build_ass
from dzhura_helper_bot.karaoke.syllables import syllable_round
from dzhura_helper_bot.karaoke.verify import Problem, check_song, check_timing, heard_marks

NEEDED = ("aligned.json", "listen.json", "countin.json")
REWRITTEN = ("aligned.json", "karaoke.ass")

Found = dict[str, object]
Results = dict[str, list[Found]]


def _found(problems: list[Problem]) -> list[Found]:
    return [{"check": p.check, "at": round(p.at, 2), "text": p.text} for p in problems]


def _key(problem: Found) -> tuple[object, object, object]:
    return problem["check"], problem["at"], problem["text"]


def summarize(results: Results) -> dict[str, int]:
    """How many problems of each check id there are over all songs."""
    return dict(sorted(Counter(str(p["check"]) for found in results.values() for p in found).items()))


def compare(old: Results, new: Results) -> dict[str, dict[str, list[Found]]]:
    """The songs whose problems differ: the `new` ones and the `gone` ones, in the order of the songs in `new`, then `old`."""
    changes: dict[str, dict[str, list[Found]]] = {}
    for song in [*new, *(s for s in old if s not in new)]:
        before, after = old.get(song, []), new.get(song, [])
        had, has = {_key(p) for p in before}, {_key(p) for p in after}
        added = [p for p in after if _key(p) not in had]
        gone = [p for p in before if _key(p) not in has]
        if added or gone:
            changes[song] = {"new": added, "gone": gone}
    return changes


def _line(sign: str, problem: Found) -> str:
    return f"  {sign} {problem['check']} {problem['at']} {problem['text']}"


def format_changes(changes: dict[str, dict[str, list[Found]]]) -> str:
    """The changed songs, each with its new problems first, then the ones that went."""
    if not changes:
        return "no changes"
    out: list[str] = []
    for song, diff in changes.items():
        out.append(song)
        out += [_line("+", p) for p in diff["new"]] + [_line("-", p) for p in diff["gone"]]
    return "\n".join(out)


def _format_totals(results: Results) -> str:
    totals = summarize(results)
    return "\n".join(
        [f"total {sum(totals.values())} in {len(results)} songs", *(f"  {c}: {n}" for c, n in totals.items())]
    )


def missing_cache(song: str) -> list[str]:
    """The cache files a song folder lacks (empty when the song can be replayed)."""
    return [name for name in (*NEEDED, "meta.json", "lyrics.json") if not Path(song, name).exists()]


def scratch_copy(song: str, scratch: str) -> None:
    """Symlinks every file of the song folder into `scratch`, except the two the replay writes."""
    for name in os.listdir(song):
        if name not in REWRITTEN:
            os.symlink(os.path.abspath(os.path.join(song, name)), os.path.join(scratch, name))


def _writer(song: str, scratch: str) -> Callable[[list[dict]], None]:
    meta = json.loads(Path(song, "meta.json").read_text(encoding="utf-8"))
    count_in = json.loads(Path(song, "countin.json").read_text(encoding="utf-8"))
    title = f"{meta['artist']} — {meta['track']}" if meta.get("artist") and meta.get("track") else meta["title"]
    width, height = wide_size(meta["width"], meta["height"])

    def write(lines: list[dict]) -> None:
        Path(scratch, "aligned.json").write_text(json.dumps(lines, ensure_ascii=False), encoding="utf-8")
        shown = delay(split_backing(lines), count_in["pause"])
        Path(scratch, "karaoke.ass").write_text(
            build_ass(shown, width, height, title, count_in["beats"] or None), encoding="utf-8"
        )

    return write


def replay_song(song: str, scratch: str) -> tuple[list[Problem], list[float | None]]:
    """The problems of a song after the timing, ad-lib and syllable rounds, replayed in `scratch` on the cached inputs,
    and how far each etalon point of the song is from its word."""
    scratch_copy(song, scratch)
    write = _writer(song, scratch)
    pause = json.loads(Path(song, "countin.json").read_text(encoding="utf-8"))["pause"]
    lines = [ln for ln in json.loads(Path(song, "aligned.json").read_text(encoding="utf-8")) if not ln.get("adlib")]
    write(lines)
    moved, _ = timing_round(scratch, lines, check_song(scratch), write)
    for line in moved:
        line.setdefault("singer", 0)
    with_adlibs = adlib_round(scratch, moved, pause, heard_marks(song) or [], write)
    syllable_round(scratch, with_adlibs, check_song(scratch), write)
    found = errors(
        os.path.basename(os.path.normpath(song)), json.loads(Path(scratch, "aligned.json").read_text("utf-8"))
    )
    return [*check_song(scratch), *check_timing(scratch), *off(found)], [e for _, e in found]


def check_all(root: str) -> tuple[Results, list[float | None]]:
    """The replayed problems of every song folder under `root`, one song at a time (a folder with no full cache is
    skipped), and how far each etalon point is from its word."""
    results: Results = {}
    etalon: list[float | None] = []
    for name in sorted(os.listdir(root)):
        song = os.path.join(root, name)
        if not os.path.isdir(song):
            continue
        missing = missing_cache(song)
        if missing:
            print(f"skip {name}: no {', '.join(missing)}", flush=True)
            continue
        with tempfile.TemporaryDirectory() as scratch:
            problems, found = replay_song(song, scratch)
        results[name] = _found(problems)
        etalon += found
        print(f"{name}: {len(results[name])}", flush=True)
        for p in results[name]:
            print(f"  {p['check']} {p['at']} {p['text']}", flush=True)
    return results, etalon


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default="data/karaoke", help="folder with the song folders")
    parser.add_argument("--save", help="write the result to this JSON file")
    parser.add_argument("--compare", help="print only the songs that changed against this saved run")
    args = parser.parse_args()
    results, etalon = check_all(args.root)
    print(_format_totals(results))
    print(score(etalon))
    if args.save:
        Path(args.save).write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    if args.compare:
        print(format_changes(compare(json.loads(Path(args.compare).read_text(encoding="utf-8")), results)))


if __name__ == "__main__":
    main()
