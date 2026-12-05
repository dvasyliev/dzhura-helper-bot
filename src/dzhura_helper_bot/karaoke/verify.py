"""Checks a karaoke for the mistakes seen so far: the words and subtitles before the render, the video after it.

Each problem has a check id and a time on the video (after the count-in pause).
Run: uv run python -m dzhura_helper_bot.karaoke.verify "<song folder>" "<video name>.mp4"
"""

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np

from dzhura_helper_bot.karaoke.align import (
    BREAK,
    CRAMMED,
    MAX_DRIFT,
    SAMPLE_RATE,
    is_misplaced,
    is_squeezed,
    lead,
    voiced_frames,
)
from dzhura_helper_bot.karaoke import agree, held, unsung
from dzhura_helper_bot.karaoke.agree import WORD_TIME, hums_on_words, in_doubt, nearest, plain, repeats_off
from dzhura_helper_bot.karaoke.ass_read import events, lyrics
from dzhura_helper_bot.karaoke.backing import backing_spans, split_backing
from dzhura_helper_bot.karaoke.countin import delay
from dzhura_helper_bot.karaoke.fetch import is_vocals_video
from dzhura_helper_bot.karaoke.sounding import Voice, voice_of, voice_problems, voiced_share
from dzhura_helper_bot.karaoke.repeats import ends_with_marker, is_label
from dzhura_helper_bot.karaoke.subtitles import DIGITS, HIDE_AFTER, MARKER_GAP, SHOW_AHEAD, SIDES, text_width
from dzhura_helper_bot.karaoke.timing import fill_times, heard_marks, heard_words, second_marks

# Decoding or probing one rendered clip takes seconds; 10 minutes only catches a hung ffmpeg.
PROBE_TIMEOUT = 10 * 60
HOP = SAMPLE_RATE // 20  # 50 ms frames
SILENT_TAIL = 0.5  # a word held this long over silence is stretched past the singing
SYNC = 0.15  # the video's sound may drift this far from the clip's music
SYNC_REACH = 0.5  # the sound is cut from the same file, so a real offset is small; further is the next bar of the beat
SLACK = 0.3  # a line may show or hide this much past SHOW_AHEAD and HIDE_AFTER (rounding, fades)
NO_TEXT = 2.0  # seconds of singing with no line on screen
VOICE_IN_LINE = -50.0  # dBFS: the karaoke mix minus the music is quieter than this under a line, or a voice is left
AFTER_VOICE = 1.0  # a line may start this long after the voice ends; later is laid past the singing
HELD = 0.5  # share of voiced frames past the other marks' end that makes a late end a held note


@dataclass
class Problem:
    check: str  # silent-word, misplaced-word, overlap, squeezed, lrc-drift, short-line, countdown, marker, hang,
    # early, no-text, length, click, sound-sync, voice-in-line, untexted-voice, lyrics-label, word-time, fill, after-voice,
    # hum-on-words, hum-time, repeat-time, unsung, held-note, singer, flash, unlit-voice, late-start,
    # etalon (check_all only)
    at: float
    text: str

    def __str__(self) -> str:
        return f"{_at(self.at)} {self.text}"


def _loudness(samples: np.ndarray) -> tuple[np.ndarray, float]:
    frames = samples[: len(samples) // HOP * HOP].reshape(-1, HOP)
    rms = np.sqrt((frames**2).mean(axis=1))
    return rms, 0.05 * float(np.percentile(rms, 95))


def _at(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:05.2f}"


def check_words(lines: list[dict], samples: np.ndarray) -> list[Problem]:
    """Words held over silence, and words placed where no one sings."""
    rms, loud = _loudness(samples)
    voiced = rms > loud
    problems = []
    for line in lines:
        for w in lead(line)["words"]:  # backing in brackets is hidden and sung over the lead, wherever it lands
            a, b = int(w["start"] * 20), int(w["end"] * 20)
            silent = int((~voiced[a:b]).sum()) / 20
            if silent >= SILENT_TAIL and silent > (b - a) / 40:
                problems.append(Problem("silent-word", w["start"], f"«{w['text']}» held {silent:.1f} s over silence"))
            if is_misplaced(w["start"], voiced):
                problems.append(Problem("misplaced-word", w["start"], f"«{w['text']}» starts where no one sings"))
    return problems


def check_after_voice(lines: list[dict], samples: np.ndarray) -> list[Problem]:
    """Lines that start after the vocals have ended: laid past the singing, where the stem has no voice."""
    voiced = np.flatnonzero(voiced_frames(samples, SAMPLE_RATE))
    if not len(voiced):
        return []
    end = (int(voiced[-1]) + 1) / 20
    return [
        Problem(
            "after-voice",
            line["words"][0]["start"],
            f"«{line['text']}» starts {line['words'][0]['start'] - end:.1f} s after the voice ends ({_at(end)})",
        )
        for line in lines
        if line["words"][0]["start"] > end + AFTER_VOICE
    ]


def check_lines(lines: list[dict], lrc: list[dict]) -> list[Problem]:
    """Overlapping lines, lines squeezed into too little time, lines far from their LRC timing."""
    lines = [l for l in lines if not l.get("adlib")]  # shown from the transcript, not in the LRC
    problems = []
    for a, b in zip(lines, lines[1:], strict=False):
        if b["words"][0]["start"] < lead(a)["words"][-1]["end"] - 0.05:  # a's backing may go on under b
            problems.append(
                Problem("overlap", b["words"][0]["start"], f"«{b['text']}» starts before «{a['text']}» ends")
            )
    for line in lines:
        if is_squeezed(line):
            span = line["words"][-1]["end"] - line["words"][0]["start"]
            problems.append(
                Problem("squeezed", line["words"][0]["start"], f"«{line['text']}» squeezed into {span:.1f} s")
            )
    for line in lines:
        if (at := agree.split_at(line)) is not None:
            a, b = line["words"][at - 1 : at + 1]
            note = f"«{line['text']}» split: «{a['text']}» {a['end']:.2f}, «{b['text']}» {b['start']:.2f}"
            problems.append(Problem("split-line", a["end"], note))
    if any(l["lrc_start"] is not None for l in lrc):  # some lines may have no time (LRCLIB matched only part)
        drifts = [
            None if l["lrc_start"] is None else a["words"][0]["start"] - l["lrc_start"]
            for a, l in zip(lines, lrc, strict=True)
        ]
        seen = sorted(d for d in drifts if d is not None)
        offset = seen[len(seen) // 2]
        for i, (line, d) in enumerate(zip(lines, drifts, strict=True)):
            if d is None:
                continue
            start = line["words"][0]["start"]
            if abs(d - offset) > MAX_DRIFT:
                problems.append(Problem("lrc-drift", start, f"«{line['text']}» {d - offset:+.1f} s from its LRC time"))
            nxt = lrc[i + 1]["lrc_start"] if i + 1 < len(lrc) else None
            span = line["words"][-1]["end"] - start
            before_break = i + 1 < len(lines) and lines[i + 1]["words"][0]["start"] - line["words"][-1]["end"] > BREAK
            if (
                not before_break
                and nxt is not None
                and lrc[i]["lrc_start"] is not None
                and span < CRAMMED * (nxt - lrc[i]["lrc_start"]) / 2
            ):
                problems.append(Problem("short-line", start, f"«{line['text']}» much shorter than in the LRC"))
    return problems


def check_ass(ass: str, lines: list[dict]) -> list[Problem]:
    """Every countdown bar has all its digits; every line after a pause has its marker; no line shows up too early
    or stays too long."""
    shown = events(ass)
    problems = []
    for start, end, style, text in shown:
        if style == "Countdown" and "\\clip" in text:
            digits = [e for e in shown if e[2] == "Digit" and start - 0.01 <= e[0] < end + 0.5]
            if len(digits) < DIGITS:
                problems.append(Problem("countdown", start, f"countdown shows {len(digits)} digits, not {DIGITS}"))
    markers = [e[1] for e in shown if e[2] == "Marker"]
    for prev, line in zip([None, *lines], lines, strict=False):
        start = line["words"][0]["start"]
        gap = start - (prev["words"][-1]["end"] if prev else 0.0)
        if gap >= MARKER_GAP and not any(abs(m - start - 0.05) < 0.1 for m in markers):
            problems.append(Problem("marker", start, f"«{line['text']}» after a {gap:.1f} s pause has no marker"))
    for show, hide, words in lyrics(ass):
        text, sung_from, sung_to = " ".join(w[0] for w in words), words[0][1], words[-1][2]
        if sung_from - show > SHOW_AHEAD + SLACK:
            problems.append(
                Problem("early", (show + sung_from) / 2, f"«{text}» shows {sung_from - show:.1f} s before it is sung")
            )
        if hide - sung_to > HIDE_AFTER + SLACK:
            problems.append(
                Problem("hang", (sung_to + hide) / 2, f"«{text}» stays {hide - sung_to:.1f} s after it is sung")
            )
    return problems


def no_text_spans(
    ass: str, samples: np.ndarray, pause: float = 0.0, backing: Sequence[tuple[float, float]] = ()
) -> list[tuple[float, float]]:
    """(start, end) in song time of the stretches where the vocal stem is loud but no line is on screen; `samples`
    start at the song, after `pause`. `backing`: song-time spans of bracketed backing, hidden on purpose."""
    hop = SAMPLE_RATE // 10  # 0.1 s frames
    n = len(samples) // hop
    db = 20 * np.log10(np.sqrt((samples[: n * hop].reshape(n, hop) ** 2).mean(axis=1)) + 1e-9)
    loud = db > max(float(np.percentile(db, 95)) - 18, -60)
    shown = np.zeros(n, dtype=bool)
    for show, hide, _ in lyrics(ass):
        shown[max(0, int(np.floor((show - pause) * 10))) : max(0, int(np.ceil((hide - pause) * 10)))] = True
    for start, end in backing:
        shown[max(0, int(np.floor(start * 10))) : max(0, int(np.ceil(end * 10)))] = True
    spans = []
    i = 0
    while i < n:
        if loud[i] and not shown[i]:
            j = i
            while j < n and not shown[j] and (loud[j] or (j + 1 < n and loud[j + 1])):  # a 0.1 s dip does not end it
                j += 1
            if (j - i) / 10 >= NO_TEXT:
                spans.append((i / 10, j / 10))
            i = j
        i += 1
    return spans


def check_no_text(
    ass: str,
    samples: np.ndarray,
    pause: float = 0.0,
    backing: Sequence[tuple[float, float]] = (),
    heard: Sequence[dict] = (),
) -> list[Problem]:
    """Stretches where the vocal stem is loud but no line is on screen (see no_text_spans), with the words Whisper
    heard there (`heard`, song time): sung, but in no lyric line."""
    problems = []
    for s, e in no_text_spans(ass, samples, pause, backing):
        words = " ".join(h["text"] for h in heard if s - 0.1 <= h["start"] < e)
        note = f"singing for {e - s:.1f} s with no line on screen" + (f", heard «{words}»" if words else "")
        problems.append(Problem("no-text", s + pause, note))
    return problems


def check_voice_in_line(
    lines: list[dict], karaoke: np.ndarray, music: np.ndarray, sr: int, pause: float
) -> list[Problem]:
    """A voice left in the karaoke mix under a line: what the mix has over the music is louder than VOICE_IN_LINE."""
    n = min(len(karaoke), len(music))
    voice = karaoke[:n] - music[:n]
    problems = []
    for line in lines:
        start, end = line["words"][0]["start"], line["words"][-1]["end"]
        span = voice[int(start * sr) : int(end * sr)]
        if len(span) and 20 * np.log10(np.sqrt((span**2).mean()) + 1e-9) > VOICE_IN_LINE:
            problems.append(Problem("voice-in-line", start + pause, f"voice left under the line «{line['text']}»"))
    return problems


def check_labels(ass: str) -> list[Problem]:
    """A label or a repeat marker on screen as a line: «Приспів:», «Я Адам x2»."""
    problems = []
    for _, _, words in lyrics(ass):
        text = " ".join(w[0] for w in words)
        if is_label(text) or ends_with_marker(text):
            problems.append(Problem("lyrics-label", words[0][1], f"a label on screen: «{text}»"))
    return problems


def check_fit(ass: str) -> list[Problem]:
    """A row of the title card or a lyric line wider than the frame less its side margins: cut at the edges."""
    frame = re.search(r"PlayResX: (\d+)", ass)
    if not frame:  # a bare list of events has no frame to measure against
        return []
    room = int(frame.group(1)) - SIDES
    sizes = dict(re.findall(r"Style: (\w+),[^,]*,(\d+)", ass))
    problems = []
    for show, _, style, text in events(ass):
        if style not in ("Title", "Lyric"):
            continue
        fs = re.search(r"\\fs(\d+)", text)
        size = int(fs.group(1)) if fs else int(sizes[style])
        for row in re.sub(r"\{[^}]*\}", "", text).split("\\N"):
            if (w := text_width(row.strip(), size)) > room + 1:
                problems.append(Problem("fit", show, f"«{row.strip()}» is {w:.0f} px wide, the frame has {room}"))
    return problems


_ENTITY = re.compile(r"&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);")


def check_entities(ass: str) -> list[Problem]:
    """HTML code a lyrics site left in the text, on screen as a word: «&quot;де»."""
    return [
        Problem("html-entity", start, f"HTML code on screen: «{text}»")
        for _, _, words in lyrics(ass)
        for text, start, _ in words
        if _ENTITY.search(text)
    ]


def check_word_times(
    ass: str, second: list[dict], heard: list[dict], pause: float, voice: Voice | None = None
) -> list[Problem]:
    """A shown word that starts or ends more than WORD_TIME off both other marks (the second aligner's and Whisper's,
    in song time), on the same side. A word Whisper hears inside ours is a stretched one, heard only in part, and an
    end held on over the voice (`voice`, the vocal stem) past both others' is a held note they cut short. Where the two
    others disagree with each other (a long «у-у-у», an echo) nothing is settled, so nothing is reported."""
    problems = []
    for _, _, words in lyrics(ass):
        for text, start, end in words:
            if not plain(text):
                continue
            b, h = nearest(second, text, start - pause), nearest(heard, text, start - pause)
            if b is None or h is None:
                continue
            if any(
                plain(m["text"]) == plain(text) and start - pause <= m["start"] and m["end"] <= end - pause
                for m in heard
            ):
                continue  # a stretched word («ко-ме-ти»): Whisper hears only part of it, inside ours
            for edge, ours in (("start", start - pause), ("end", end - pause)):
                db, dh = ours - b[edge], ours - h[edge]
                if abs(db) > WORD_TIME and abs(dh) > WORD_TIME and db * dh > 0:
                    if (
                        edge == "end"
                        and db > 0
                        and voice
                        and voiced_share(voice, max(b["end"], h["end"]), ours) >= HELD
                    ):
                        continue  # a held note the others cut short
                    lo, hi = sorted((abs(db), abs(dh)))
                    side = "late" if db > 0 else "early"
                    problems.append(
                        Problem("word-time", start, f"«{text}» {edge}s {lo:.1f}–{hi:.1f} s {side} by two other marks")
                    )
                    break  # one line per word
    return problems


def check_fill(video: str, ass: str) -> list[Problem]:
    """A word whose blue fill on the rendered video starts or ends more than WORD_TIME off the subtitles' time."""
    problems = []
    for text, at, start, end in fill_times(video, ass):
        if start is None or end is None:
            problems.append(Problem("fill", at, f"«{text}» never fills on the video"))
        elif max(abs(start), abs(end)) > WORD_TIME:
            problems.append(Problem("fill", at, f"«{text}» fills {start:+.1f} s, ends {end:+.1f} s off its time"))
    return problems


def _decode(path: str, sr: int = 11025, start: float = 0.0) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(start), "-i", path, "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        capture_output=True,
        check=True,
        timeout=PROBE_TIMEOUT,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def _length(video: str, kind: str) -> float:
    out = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            kind,
            "-show_entries",
            "stream=duration",
            "-of",
            "csv=p=0",
            video,
        ],
        capture_output=True,
        text=True,
        check=True,
        timeout=PROBE_TIMEOUT,
    ).stdout
    return float(out)


def check_sync(sound: np.ndarray, music: np.ndarray, pause: float, sr: int = 11025) -> list[Problem]:
    """The video's sound (from the song's start) in step with the clip's music, every 30 s."""
    import librosa

    hop = 256
    got = librosa.onset.onset_strength(y=sound, sr=sr, hop_length=hop)
    want = librosa.onset.onset_strength(y=music, sr=sr, hop_length=hop)
    fps, reach = sr / hop, int(SYNC_REACH * sr / hop)
    problems = []
    for t in range(10, int(len(want) / fps) - 30, 30):
        s, e = int(t * fps), int((t + 20) * fps)
        x = want[s:e] - want[s:e].mean()
        scores = {
            d: float(np.dot(x, got[s + d : e + d] - got[s + d : e + d].mean()))
            for d in range(-reach, reach + 1)
            if 0 <= s + d and e + d <= len(got)
        }
        if scores:
            lag = max(scores, key=lambda d: scores[d]) / fps
            if abs(lag) > SYNC:
                problems.append(Problem("sound-sync", t + pause, f"sound {lag:+.2f} s off the clip's music"))
    return problems


def check_video(video: str, music: str, pause: float, clicks: list[float]) -> list[Problem]:
    """Picture and sound of equal length, clicks inside the pause, the sound in step with the clip's music."""
    problems = []
    v, a = _length(video, "v"), _length(video, "a")
    if abs(v - a) > 0.2:
        problems.append(Problem("length", min(v, a), f"picture {v:.1f} s, sound {a:.1f} s"))
    if clicks and clicks[-1] + 0.05 > pause:
        problems.append(Problem("click", clicks[-1], f"a count-in click falls on the song (it starts at {_at(pause)})"))
    sr = 11025
    return [*problems, *check_sync(_decode(video, sr, pause), _decode(music, sr), pause, sr)]


def _count_in(work: str) -> dict:
    path = Path(work, "countin.json")
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"pause": 0.0, "beats": []}


def check_mix(work: str) -> list[Problem]:
    """The music-only karaoke mix in a song folder: no voice left under a line. Old songs have no mix: nothing to check."""
    mix = os.path.join(work, "stems", "karaoke.wav")
    if not os.path.exists(mix):
        return []
    lines = split_backing(json.loads(Path(work, "aligned.json").read_text(encoding="utf-8")))
    music = _decode(os.path.join(work, "stems", "music.wav"))
    return check_voice_in_line(lines, _decode(mix), music, 11025, _count_in(work)["pause"])


def vocals(work: str) -> np.ndarray:
    """The song's vocal stem as the word checks and `voiced_frames` read it."""
    return _decode(os.path.join(work, "stems", "vocals.wav"), SAMPLE_RATE)


def check_song(work: str) -> list[Problem]:
    """The words, lines and subtitles in a song folder, before the render: no video or model needed."""
    lines = json.loads(Path(work, "aligned.json").read_text(encoding="utf-8"))
    lrc = json.loads(Path(work, "lyrics.json").read_text(encoding="utf-8"))
    shown = split_backing(lines)  # the subtitles have no backing
    pause = _count_in(work)["pause"]
    samples = vocals(work)
    ass = Path(work, "karaoke.ass").read_text(encoding="utf-8")
    sung = [*check_words(lines, samples), *check_after_voice(lines, samples), *check_lines(lines, lrc)]  # song time
    problems = [
        *(replace(p, at=p.at + pause) for p in sung),
        *check_ass(ass, delay(shown, pause)),
        *check_labels(ass),
        *check_fit(ass),
        *check_entities(ass),
        *check_no_text(ass, samples, pause, backing_spans(shown), heard_words(work)),
    ]
    return sorted(problems, key=lambda p: p.at)


def check_timing(work: str) -> list[Problem]:
    """The voice checks of `sounding` on every song, then check_word_times on a song folder, against the marks of
    timing (cached; a non-Ukrainian song has none). The second aligner loads only when Whisper alone puts a shown word off (agree.in_doubt): otherwise nothing is reported."""
    shown = split_backing(json.loads(Path(work, "aligned.json").read_text(encoding="utf-8")))
    pause = _count_in(work)["pause"]
    samples = vocals(work)
    voice = voice_of(samples)
    sung = [Problem(check, at + pause, text) for check, at, text in voice_problems(shown, voice)]
    heard = heard_marks(work)
    if heard is None:
        return sung
    hums = [*sung, *(Problem("hum-on-words", at + pause, text) for at, text in hums_on_words(shown, heard))]
    hums += [Problem(check, at + pause, text) for check, at, text in held.voice_notes(shown, heard, samples)]
    hums += [Problem("unsung", at + pause, text) for at, text in unsung.unsung_notes(shown, heard)]
    if not in_doubt(shown, heard):
        return hums
    ass = Path(work, "karaoke.ass").read_text(encoding="utf-8")
    second = second_marks(work)
    repeats = [Problem("repeat-time", at + pause, text) for at, text in repeats_off(shown, second, heard)]
    return [*hums, *repeats, *check_word_times(ass, second, heard, pause, voice)]


def verify(work: str, video: str) -> list[Problem]:
    """check_song and check_timing, then the rendered video `video` in that folder; for the music version, with
    check_mix."""
    count = _count_in(work)
    stems = os.path.join(work, "stems")
    mix = os.path.join(stems, "karaoke.wav")  # the music version's sound; old songs have only the music
    with_vocals = is_vocals_video(video)  # its sound is the clip's own, checked against the music
    music = mix if os.path.exists(mix) and not with_vocals else os.path.join(stems, "music.wav")
    path, ass = os.path.join(work, video), Path(work, "karaoke.ass").read_text(encoding="utf-8")
    video_problems = [*check_video(path, music, count["pause"], count["beats"] or []), *check_fill(path, ass)]
    mix_problems = [] if with_vocals else check_mix(work)
    return sorted([*check_song(work), *check_timing(work), *mix_problems, *video_problems], key=lambda p: p.at)


def main() -> None:
    from dzhura_helper_bot.karaoke.ass_checks import ass_notes  # here: ass_checks and vote import this module
    from dzhura_helper_bot.karaoke.singer_labels import work_notes as singer_notes
    from dzhura_helper_bot.karaoke.vote import work_notes

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("song", help="the song's folder")
    parser.add_argument("video", help="the karaoke video's file name in that folder")
    args = parser.parse_args()
    problems = verify(args.song, args.video)
    print("\n".join(map(str, problems)) or "OK", file=sys.stderr)
    notes = [
        *ass_notes(Path(args.song, "karaoke.ass").read_text(encoding="utf-8")),
        *work_notes(args.song),
        *singer_notes(args.song),
    ]  # reported only: the exit code ignores them
    if notes:
        print("Subtitle notes (not problems):", *notes, sep="\n", file=sys.stderr)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
