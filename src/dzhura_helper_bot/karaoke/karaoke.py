"""Makes a karaoke video from a YouTube clip.

Reads a JSON job from stdin:
  {"url": "https://youtu.be/B0bnhONb2kM", "id": "B0bnhONb2kM", "versions": ["music", "vocals"], "data_dir": "data/karaoke",
   "lyrics_text": null, "reuse": false, "genius_token": null}
With "reuse", a version whose video was made before is not made again: its video event comes right after the download.
Steps cache their output in the song's folder, <data_dir>/<Artist - Title>/ (found again by the id), so a second run of the same clip only redoes what changed.
Prints JSON lines: {"step": "download"|"separate"|"listen"|"lyrics"|"align"|"render"} as each starts;
then a {"storyboard": {"sheets": [...], "expected": path}} (contact sheets of the video, before the first video), then a {"video": path, "full": full-quality path, "title", "duration", "width", "height"} per version in order, or
{"error": "..."}. Lyrics come from the owner, else the first site in SITES with lyrics that match what was heard; when none
has, the transcript is used and a {"guessed_lyrics": "..."} comes before the align step.
Usage: echo '<job>' | uv run python -m dzhura_helper_bot.karaoke.karaoke
"""

import json
import os
import sys
import warnings
from collections.abc import Callable
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

warnings.filterwarnings("ignore")

from dzhura_helper_bot.karaoke import align as align_module  # noqa: E402
from dzhura_helper_bot.karaoke.adlibs import add_adlibs  # noqa: E402
from dzhura_helper_bot.karaoke.agree import (
    follow_repeats,
    in_doubt,
    join_split,
    move_agreed,
    move_agreed_lines,
    snap_lines,
    split_at,
    start_at_voice,
)  # noqa: E402
from dzhura_helper_bot.karaoke.align import ALIGNER_LANGUAGE, SAMPLE_RATE, align, spread_crammed, voiced_frames  # noqa: E402
from dzhura_helper_bot.karaoke.backing import BACKING_VOCALS, backing_spans, mix_backing, split_backing  # noqa: E402
from dzhura_helper_bot.karaoke.choose import FAILED, ask_claude  # noqa: E402
from dzhura_helper_bot.karaoke.countin import SOON, count_in, delay  # noqa: E402
from dzhura_helper_bot.karaoke.fetch import fetch, finished, outputs  # noqa: E402
from dzhura_helper_bot.karaoke.lrc_times import add_times  # noqa: E402
from dzhura_helper_bot.karaoke.frame import wide_size, widen_filter  # noqa: E402
from dzhura_helper_bot.karaoke.listen import listen  # noqa: E402
from dzhura_helper_bot.karaoke.poster import save_poster  # noqa: E402
from dzhura_helper_bot.karaoke.lyrics import (
    MATCH_THRESHOLD,
    Line,
    closeness,
    coverage,
    drop_unheard_edges,
    match_score,
    own_lyrics,
    parse_lrc,
    parse_plain,
    pick,
    bare_track,
    search,
    search_text,
    same_artist,
    split_title,
    text_language,
    too_short,
)  # noqa: E402
from dzhura_helper_bot.karaoke.render import render  # noqa: E402
from dzhura_helper_bot.karaoke.repeats import variants  # noqa: E402
from dzhura_helper_bot.karaoke.reuse import code, remember, remembered, stamp, step_key  # noqa: E402
from dzhura_helper_bot.karaoke.sounding import MEASURES  # noqa: E402
from dzhura_helper_bot.karaoke.storyboard import storyboard  # noqa: E402
from dzhura_helper_bot.karaoke.subtitles import build_ass  # noqa: E402
from dzhura_helper_bot.karaoke.syllables import syllable_round  # noqa: E402
from dzhura_helper_bot.karaoke.timing import heard_marks, second_marks  # noqa: E402
from dzhura_helper_bot.karaoke.held import fit_held_hums, held_notes, pitch  # noqa: E402
from dzhura_helper_bot.karaoke.hums import end_adlib_hums, place_voice_hums  # noqa: E402
from dzhura_helper_bot.karaoke.unsung import cut_unsung  # noqa: E402
from dzhura_helper_bot.karaoke.verify import (  # noqa: E402
    Problem,
    check_fill,
    check_mix,
    check_song,
    check_timing,
    check_video,
    no_text_spans,
    vocals,
)  # noqa: E402
from dzhura_helper_bot.shared import genius, mychords, pisni  # noqa: E402

UNSUPPORTED = "Only Ukrainian, Russian and English songs are supported."
MAX_FIXES = 2  # rounds of fix and check before the render
FIXED_BY_SPREADING = {"squeezed", "misplaced-word"}  # check ids spread_crammed repairs

events = sys.stdout
sys.stdout = sys.stderr  # libraries that print must not mix into the events


def emit(event: dict) -> None:
    events.write(json.dumps(event, ensure_ascii=False) + "\n")
    events.flush()


def find_lyrics(meta: dict, language: str) -> dict | Literal["unreachable"] | None:
    """LRCLIB result for the clip: by its artist/track, by the first of its credited artists, by «Artist – Title» from the video title, then by the song's name alone with the artist spelled any way; "unreachable" when it found nothing because LRCLIB did not answer."""
    first_artist = (meta["artist"] or "").split(",")[0].strip()  # LRCLIB files «A, B, C» under «A»
    tries = [(meta["artist"], meta["track"]), (first_artist, meta["track"]), split_title(meta["title"] or "")]
    unreachable, seen = False, []
    for artist, track in dict.fromkeys(t for t in tries if t and all(t)):
        results = search(artist, track)
        unreachable = unreachable or results is None
        seen += results or []
        found = pick(results or [], language, meta["duration"])
        if found:
            return found
    # LRCLIB may file the song under another spelling of the artist («VovaZiLvova») or with a suffix («Атата - Ренебе»).
    credited = [artist for artist, _ in (t for t in tries if t) if artist]
    names = [t[1] for t in tries if t and all(t)]
    for track in dict.fromkeys(name for t in names for name in (t, bare_track(t)) if name):
        results = search_text(track)
        unreachable = unreachable or results is None
        theirs = [r for r in results or [] if same_artist(r.get("artistName") or "", credited)]
        seen += theirs
        found = pick(theirs, language, meta["duration"])
        if found:
            return found
    # Whisper takes a Ukrainian song for Russian or English now and then: lyrics in another language come last.
    return pick(seen, None, meta["duration"]) or ("unreachable" if unreachable else None)


def _site_lyrics(meta: dict, find: Callable[[list[str], str], str | None]) -> str | None:
    """A lyrics site's text of the clip: by the first credited artist and the track, then by «Artist – Title» from the
    video title."""
    first_artist = (meta["artist"] or "").split(",")[0].strip()
    tries = [(first_artist, meta["track"]), split_title(meta["title"] or "")]
    for artist, track in dict.fromkeys(t for t in tries if t and all(t)):
        text = find([artist], bare_track(track))
        if text:
            return text
    return None


def _plain(source: str, text: str | None) -> list[tuple[str, list[Line]]]:
    """A plain text as lines, once for each way of reading its repeat markers."""
    return [(f"{source}, variant {n}", parse_plain(variant)) for n, variant in _readings(text or "")] if text else []


def _lrclib(meta: dict, language: str) -> list[tuple[str, list[Line]]]:
    found = find_lyrics(meta, language)
    if not isinstance(found, dict):
        return []
    if found.get("syncedLyrics"):
        return [("lrclib synced", parse_lrc(found["syncedLyrics"]))]
    return _plain("lrclib plain", found.get("plainLyrics"))


# Lyrics sites, every one asked; of the texts that cover about as much of what was heard, the one first here wins.
# pisni.in.ua and Genius come first, as they write out the repeats a singer sings, which Whisper drops. pisni.org.ua is
# not here: it forbids programs in its robots.txt.
SITES: list[Callable[[dict, str], list[tuple[str, list[Line]]]]] = [
    lambda meta, _: _plain("pisni.in.ua", _site_lyrics(meta, pisni.find_lyrics)),
    lambda meta, _: _plain("genius", _site_lyrics(meta, genius.find_lyrics)),
    _lrclib,
    lambda meta, _: _plain("mychords", _site_lyrics(meta, mychords.find_lyrics)),
]


COVERAGE_TIE = 0.02  # measured: Небо нахилю's four sites all 0.58; Комети pisni.in.ua 0.84, mychords 0.81


def _fits(lines: list[Line], heard: str) -> bool:
    text = " ".join(ln["text"] for ln in lines)
    return match_score(text, heard) >= MATCH_THRESHOLD and not too_short(text, heard)


CLAUDE_MARGIN = (
    0.15  # a source within this coverage of the best is a rival; Комети 0.84 vs 0.81, Небо нахилю four at 0.58
)
SAME_TEXT = 0.9  # rivals this close to a text already in the running are the same text: no judge needed


def _choose(work: str | None, heard: str, texts: list[str]) -> int | None:
    """Claude's pick among the texts (0-based, None for none or a failure), remembered in lyrics-choice.json for the same
    texts when Claude really answered."""
    key, path = step_key(texts, heard), os.path.join(work or "", "lyrics-choice.json")
    if work and os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                saved = json.load(f)
            if saved.get("key") == key:
                return saved["pick"]
        except (ValueError, AttributeError, KeyError):  # an unreadable file is a miss
            pass
    pick = ask_claude(heard, texts)
    if pick == FAILED:  # a failure is not an answer: the next run asks again
        return None
    if work:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"key": key, "pick": pick}, f)
    return pick


def matching_lyrics(
    meta: dict, language: str, heard: str, work: str | None = None
) -> tuple[list[Line], str, str] | None:
    """The lines that cover the most of what was heard, from every site in SITES whose text matches it (a text with
    repeat markers counts once for each way of reading them); within COVERAGE_TIE of the best, the one first in SITES
    wins. When another site within CLAUDE_MARGIN has a really different text, Claude picks among them (the coverage
    winner stands when it fails). With the language they are in and where they came from; None when no site has
    lyrics that match what was heard (or none answers)."""
    candidates = [
        (source, drop_unheard_edges(lines, heard)) for site in SITES for source, lines in site(meta, language)
    ]
    scored = [(coverage(lines, heard), source, lines) for source, lines in candidates if _fits(lines, heard)]
    if not scored:
        return None
    best = max(score for score, _, _ in scored)
    winner = next(c for c in scored if c[0] >= best - COVERAGE_TIE)
    running = [winner]
    for score, source, lines in sorted(scored, key=lambda c: -c[0]):  # each site offers its best variant
        site = source.split(", variant")[0]
        if score >= best - CLAUDE_MARGIN and site not in {r[1].split(", variant")[0] for r in running}:
            if all(closeness(lines, "\n".join(ln["text"] for ln in r[2])) < SAME_TEXT for r in running):
                running.append((score, source, lines))
    if len(running) > 1:
        pick = _choose(work, heard, ["\n".join(ln["text"] for ln in r[2]) for r in running])
        winner = running[pick] if pick is not None else winner
    _, source, lines = winner
    return lines, text_language("\n".join(ln["text"] for ln in lines)) or language, source


def _readings(text: str) -> list[tuple[int, str]]:
    """The ways to read the repeats in the text, numbered from 1."""
    return list(enumerate(variants(text), 1))


def own_lines(text: str, heard: str) -> tuple[list[Line], str]:
    """The owner's text as lines, read the way closest to what was heard, and its source, «own, variant N»."""
    number, lines = max(
        ((n, parse_plain(variant)) for n, variant in _readings(text)), key=lambda c: closeness(c[1], heard)
    )
    return lines, f"own, variant {number}"


class Job(BaseModel):
    url: str
    id: str
    versions: list[str]
    data_dir: str
    lyrics_text: str | None = None
    reuse: bool = False
    genius_token: str | None = None  # who sings, for the duet colours; without it the names in the title are used
    one_colour: bool = False  # every line one singer, when the colours the voices were split into look wrong


def place_words(
    work: str, vocals_wav: str, lines: list[Line], language: str, meta: dict, token: str | None
) -> list[dict]:
    """The lines with each word's time and singer: aligned.json and singers.json from the run before when their inputs
    are the same, so a change to the look alone does not align the words or tell the singers apart again."""
    from dzhura_helper_bot.karaoke import singer_labels, singers

    aligned_file = os.path.join(work, "aligned.json")
    align_key = step_key(lines, language, stamp(vocals_wav), code(align_module))
    if remembered(work, "align", align_key) and os.path.exists(aligned_file):
        with open(aligned_file, encoding="utf-8") as f:
            aligned = json.load(f)  # written before the singers are marked
        aligned = [l for l in aligned if not l.get("adlib")]  # shown from the transcript; singers.json has no row
    else:
        emit({"step": "align"})
        aligned = align(vocals_wav, lines, language)
        with open(aligned_file, "w", encoding="utf-8") as f:
            json.dump(aligned, f, ensure_ascii=False, indent=1)
        remember(work, "align", align_key)

    singers_file = os.path.join(work, "singers.json")
    who = [meta["artist"], meta["track"], meta["title"], bool(token)]
    singers_key = step_key(aligned, who, stamp(vocals_wav), code(singers), code(singer_labels))
    if remembered(work, "singers", singers_key) and os.path.exists(singers_file):
        with open(singers_file, encoding="utf-8") as f:
            found = json.load(f)["lines"]
        for ln, singer in zip(aligned, found, strict=True):
            ln["singer"] = singer
    elif singers.mark_singers(work, vocals_wav, aligned, meta, token):
        remember(work, "singers", singers_key)
    return aligned


def fix_round(work: str, aligned: list[dict], problems: list[Problem]) -> list[dict]:
    """The lines with the fixes the problems call for (crammed lines spread over the voice); `aligned` itself when no
    fix applies or none changes anything, so the caller knows to stop."""
    if not any(p.check in FIXED_BY_SPREADING for p in problems):
        return aligned
    fixed = spread_crammed(aligned, voiced_frames(vocals(work), SAMPLE_RATE))
    return aligned if fixed == aligned else fixed


def timing_round(
    work: str, aligned: list[dict], problems: list[Problem], write_song: Callable[[list[dict]], None]
) -> tuple[list[dict], list[Problem]]:
    """Joins each line the aligner split over two repeats where the second aligner has it, starts each word begun over silence where it does, puts each line a whole slot off where Whisper hears it and each vocalise where Whisper hears its letter held (else where its voice begins, and over its voice when that goes on after it) with its first sound as long as its held note, then each line squeezed in before its singing and each
    word both other models put elsewhere where they put it; kept only when the song has no more problems than before, else written back as it was. The inputs come back when nothing moved."""
    heard = heard_marks(work)
    if heard is None:
        return aligned, problems
    checks = {p.check for p in problems}
    second = second_marks(work) if "silent-word" in checks or any(split_at(ln) is not None for ln in aligned) else None
    samples = vocals(work)
    voiced = voiced_frames(samples, SAMPLE_RATE)
    silent = voiced if "silent-word" in checks else None
    joined = start_at_voice(join_split(aligned, second), second, silent) if second else aligned
    hums = fit_held_hums(place_voice_hums(snap_lines(joined, heard), heard, voiced), held_notes(pitch(samples)))
    snapped = cut_unsung(hums, heard)
    doubt = in_doubt(split_backing(snapped), heard)
    if snapped is aligned and not doubt:
        return aligned, problems
    if doubt:
        second = second or second_marks(work)
        moved = move_agreed(move_agreed_lines(follow_repeats(snapped, second, heard), second, heard), second, heard)
    else:
        moved = snapped
    if moved is aligned:
        return aligned, problems
    write_song(moved)
    after = check_song(work)
    # Singing with no line is not counted: the ad-lib round lays Whisper's words there (ШОВКОВИЦЯ 1:32).
    if sum(p.check != "no-text" for p in after) <= sum(p.check != "no-text" for p in problems):
        return moved, after
    write_song(aligned)
    return aligned, problems


def adlib_round(
    work: str, aligned: list[dict], pause: float, heard: list[dict], write_song: Callable[[list[dict]], None]
) -> list[dict]:
    """The lines with a line of Whisper's words for each stretch of singing with no line, a sung sound lit as long as
    its voice (end_adlib_hums), its first sound as its note (fit_held_hums); `aligned` itself when there is none."""
    ass = Path(work, "karaoke.ass").read_text(encoding="utf-8")
    samples = vocals(work)
    spans = no_text_spans(ass, samples, pause, backing_spans(split_backing(aligned)))
    added = end_adlib_hums(add_adlibs(aligned, spans, heard), heard, voiced_frames(samples, SAMPLE_RATE))
    out = fit_held_hums(added, held_notes(pitch(samples)))
    if out is not aligned:
        write_song(out)
    return out


def emit_storyboard(work: str, video: str, aligned: list[dict], pause: float, problems: list[Problem]) -> None:
    """Sheets of the video for the reviewer, with the moments of the problems among them. The picture is the same in
    every version, so this runs once. A failure only costs the sheets, never the videos."""
    out_dir = os.path.join(work, "storyboard")
    try:
        sheets = storyboard(video, aligned, pause, out_dir, [p.at for p in problems])
    except Exception as error:  # noqa: BLE001 — the sheets are an extra
        print(f"storyboard failed: {type(error).__name__}: {error}", file=sys.stderr)
        return
    if not sheets:  # no moments, so nothing to review
        return
    emit({"storyboard": {"sheets": sheets, "expected": os.path.join(out_dir, "expected.json")}})


def run(job: Job) -> None:
    from dzhura_helper_bot.karaoke.separate import separate

    emit({"step": "download"})
    work, meta = fetch(job.url, job.data_dir, job.id)
    save_poster(job.id, work)  # the library card's landscape cover
    made = finished(work, meta, job.versions) if job.reuse else None
    if made:
        for video, full in made:
            emit({"video": video, "full": full})
        return
    emit({"step": "separate"})
    vocals_wav, music_wav = separate(work)
    emit({"step": "listen"})
    heard = listen(vocals_wav, work, f"{meta['track'] or ''} {meta['title'] or ''}")  # the artist's script says little
    own = own_lyrics(work, job.lyrics_text)
    language = (text_language(own) if own else None) or heard["language"]  # the owner's lyrics outrank Whisper's guess
    if language not in ALIGNER_LANGUAGE:
        return emit({"error": UNSUPPORTED})

    emit({"step": "lyrics"})
    if own:
        lines, source = own_lines(own, heard["text"])
    elif found := matching_lyrics(meta, language, heard["text"], work):
        lines, language, source = found
    else:
        source = "transcript"
        transcript = "\n".join(heard["lines"])
        lines = parse_plain(transcript)
        if lines:
            emit({"guessed_lyrics": transcript})
    if not lines:
        return emit({"error": "The lyrics are empty."})
    lines = add_times(work, lines, lambda: find_lyrics(meta, language))  # LRCLIB's line times under any text
    print(f"lyrics: {source}, coverage {coverage(lines, heard['text']):.2f}", file=sys.stderr)
    with open(os.path.join(work, "lyrics.json"), "w", encoding="utf-8") as f:
        json.dump(lines, f, ensure_ascii=False, indent=1)

    aligned = place_words(work, vocals_wav, lines, language, meta, job.genius_token)

    emit({"step": "render"})
    title = f"{meta['artist']} — {meta['track']}" if meta["artist"] and meta["track"] else meta["title"]
    first_word = aligned[0]["words"][0]["start"]
    pause, beats = count_in(music_wav) if first_word < SOON else (0.0, None)
    duration = meta["duration"] + pause
    with open(os.path.join(work, "countin.json"), "w", encoding="utf-8") as f:
        json.dump({"pause": pause, "beats": beats or []}, f)
    ass_path = os.path.join(work, "karaoke.ass")
    width, height = wide_size(meta["width"], meta["height"])  # a square clip is made landscape, with blurred sides

    def write_song(lines: list[dict]) -> None:
        """aligned.json (the full lines, without singers as place_words leaves it) and the subtitles of `lines` without their backing."""
        with open(os.path.join(work, "aligned.json"), "w", encoding="utf-8") as f:
            json.dump([{k: v for k, v in ln.items() if k != "singer"} for ln in lines], f, ensure_ascii=False, indent=1)
        with open(ass_path, "w", encoding="utf-8") as f:
            f.write(build_ass(delay(split_backing(lines), pause), width, height, title, beats))

    if job.one_colour:
        for ln in aligned:
            ln["singer"] = 0
    write_song(aligned)
    problems = check_song(work)
    for _ in range(MAX_FIXES):
        fixed = fix_round(work, aligned, problems)
        if fixed is aligned:
            break
        aligned = fixed
        write_song(aligned)
        problems = check_song(work)
    aligned, problems = timing_round(work, aligned, problems, write_song)
    with_adlibs = adlib_round(work, aligned, pause, heard["words"], write_song)
    if with_adlibs is not aligned:
        aligned, problems = with_adlibs, check_song(work)
    aligned, problems = syllable_round(work, aligned, problems, write_song)
    problems = sorted(
        [*problems, *check_timing(work)], key=lambda p: p.at
    )  # the second model is cached, loaded only in doubt
    mix = (
        mix_backing(work, split_backing(aligned), vocals_wav, music_wav) if BACKING_VOCALS else None
    )  # music + the voice kept
    mix_problems = (
        [
            *check_mix(work),
            *(Problem("untexted-voice", s + pause, f"voice with no lyrics for {e - s:.1f} s, cut") for s, e in mix.cut),
        ]
        if mix
        else []
    )
    karaoke_sound = mix.path if mix else music_wav
    names = outputs(meta, job.versions)
    made = render(
        ass_path,
        [("clip" if vocals else karaoke_sound, os.path.join(work, f"{name}.mp4")) for name, vocals in names],
        duration,
        count_in=(pause, beats or []),
        widen=widen_filter(meta["width"], meta["height"]),
    )
    for k, ((name, with_vocals), (out, full)) in enumerate(zip(names, made, strict=True)):
        info = [f"lyrics: {source}"]
        mixed: list[Problem] = []
        if with_vocals:
            sound = music_wav  # the clip's own sound has the vocals, so it is checked against the music
        else:
            sound = karaoke_sound
            if mix:
                info.append(f"voice kept outside the lines: {mix.kept:.1f} s")
                mixed = mix_problems
        video = os.path.join(work, os.path.basename(full))
        with open(ass_path, encoding="utf-8") as f:
            video_problems = [*check_video(video, sound, pause, beats or []), *check_fill(video, f.read())]
        left = sorted([*problems, *mixed, *video_problems], key=lambda p: p.at)
        with open(os.path.join(work, f"{name} - verify.txt"), "w", encoding="utf-8") as f:
            f.write("\n".join([*info, *map(str, left)] if left else [*info, "OK"]))
        print(f"verify {name}: {len(left)} problems", *left, sep="\n", file=sys.stderr)
        shown = [p for p in left if p.check not in MEASURES]  # the measures go to verify.txt only
        if k == 0:
            emit_storyboard(work, os.path.join(work, os.path.basename(full)), split_backing(aligned), pause, shown)
        emit(
            {
                "video": out,
                "full": full,
                "title": title,
                "duration": duration,
                "width": width,
                "height": height,
                "problems": [str(p) for p in shown],
            }
        )


if __name__ == "__main__":
    try:
        run(Job.model_validate_json(sys.stdin.read()))
    except Exception as error:  # noqa: BLE001 — the bot shows the reason to the owner
        emit({"error": f"{type(error).__name__}: {error}"})
