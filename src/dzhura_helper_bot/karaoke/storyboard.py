"""Contact sheets of a rendered karaoke video, for a reviewer who looks at pictures: the lyric band at each moment
that matters, 24 to a sheet, and expected.json with what each frame should show."""

import glob
import json
import os
import re
import subprocess

from dzhura_helper_bot.karaoke.subtitles import COLOUR_NAMES, FONT_FILE, PALETTE, lyric_band

AFTER_START = 0.4  # a line's first word has begun and the fill is under way
APART = 0.2  # moments closer than this are one moment
PER_SHEET = 24
COLUMNS, ROWS = 3, 8  # PER_SHEET as a grid
FRAME_WIDTH = 480
LABEL_STRIP = 22  # px above each frame
TIMEOUT = 10 * 60  # a decode of the whole video; a hung ffmpeg is the only thing this catches
_DIALOGUE = re.compile(r"Dialogue: \d+,([\d:.]+),([\d:.]+),Lyric,,0,0,0,,(.*)")
_SHOWN = re.compile(r"showinfo.*\] n:\s*\d+ pts")
_COLOUR = re.compile(r"\\1c(&H[0-9A-F]+&)")


def _seconds(ts: str) -> float:
    h, m, s = ts.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def _label(at: float) -> str:
    return f"{int(at // 60)}:{at % 60:05.2f}"


def _on_screen(ass_path: str) -> list[tuple[float, float, str, str]]:
    """(show, hide, text, colour name) of each Lyric event in the subtitles: what the screen has at a time."""
    events = []
    with open(ass_path, encoding="utf-8") as f:
        for found in filter(None, map(_DIALOGUE.fullmatch, f.read().splitlines())):
            start, end, text = found.groups()
            colour = _COLOUR.search(text)
            name = COLOUR_NAMES[PALETTE.index(colour.group(1))] if colour else COLOUR_NAMES[0]
            events.append((_seconds(start), _seconds(end), re.sub(r"\{[^}]*\}", "", text), name))
    return events


def _probe(video: str) -> tuple[int, int, float]:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration"]
        + ["-of", "json", video],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    info = json.loads(out)
    stream = info["streams"][0]
    return stream["width"], stream["height"], float(info["format"]["duration"])


def _moments(lines: list[dict], pause: float, extra: list[float], duration: float) -> list[float]:
    """The times (video time) to look at, sorted, with a moment within APART of the one before dropped."""
    wanted = sorted([ln["words"][0]["start"] + pause + AFTER_START for ln in lines] + extra)
    moments: list[float] = []
    for at in wanted:
        if at <= duration - 0.1 and (not moments or at - moments[-1] >= APART):  # a frame must still follow it
            moments.append(at)
    return moments


def _sum(terms: list[str]) -> str:
    """The terms added up as a balanced tree of halves: ffmpeg nests a flat a+b+c+... one level per term and gives up
    past 100 levels, which a song with 100+ moments reaches."""
    if len(terms) == 1:
        return terms[0]
    half = len(terms) // 2
    return f"({_sum(terms[:half])})+({_sum(terms[half:])})"


def _expected(at: float, lines: list[dict], pause: float, screen: list[tuple[float, float, str, str]]) -> dict:
    """What a frame at video time `at` should show: the lines on screen, and the line being sung with how far it is
    and the word being sung."""
    filling = next(
        (ln for ln in lines if ln["words"][0]["start"] + pause <= at <= ln["words"][-1]["end"] + pause), None
    )
    return {
        "at": round(at, 2),
        "time": _label(at),
        "visible": [{"text": t, "colour": c} for show, hide, t, c in screen if show <= at < hide],
        "filling": {
            "text": " ".join(word["text"] for word in filling["words"]),
            "colour": COLOUR_NAMES[filling.get("singer", 0)],
            "singing": next(
                (word["text"] for word in filling["words"] if word["start"] + pause <= at < word["end"] + pause), None
            ),
            "words_sung": int(sum(word["end"] + pause <= at for word in filling["words"])),  # a numpy pause: int64
            "words": len(filling["words"]),
        }
        if filling
        else None,
    }


def storyboard(video: str, lines: list[dict], pause: float, out_dir: str, extra: list[float]) -> list[str]:
    """Writes sheet-NN.jpg (the lyric band of the video at each moment, a time label on each frame) and expected.json
    into `out_dir`; returns the sheets' paths. `lines`: the aligned lines in song time, `pause` is added to get video
    time; `extra`: more moments in video time (where the checks found problems). The words the screen shows are read
    from karaoke.ass next to the video, which is exactly what libass drew."""
    if not os.path.exists(FONT_FILE):
        raise FileNotFoundError(f"the storyboard labels need the font {FONT_FILE}")
    width, height, duration = _probe(video)
    moments = _moments(lines, pause, extra, duration)
    os.makedirs(out_dir, exist_ok=True)
    for old in [*glob.glob(os.path.join(out_dir, "sheet-*.jpg")), os.path.join(out_dir, "expected.json")]:
        if os.path.exists(old):
            os.remove(old)
    if not moments:
        return []
    screen = _on_screen(os.path.join(os.path.dirname(os.path.abspath(video)), "karaoke.ass"))

    top, band = lyric_band(width, height)
    # A moment's frame is the first one at or after it. The label is the moment's number (n counts the frames drawtext
    # gets, from 0) and the frame's own time: minutes, seconds, hundredths. The first frame has no previous pts (NAN),
    # so it counts as "before the moment" too.
    pick = _sum([f"if(isnan(prev_pts),1,lt(prev_pts*TB,{at:.3f}))*gte(t,{at:.3f})" for at in moments])
    cs = "trunc(t*100+0.5)"
    label = (
        f"#%{{eif\\:n+1\\:d}} "
        f"%{{eif\\:trunc({cs}/6000)\\:d}}\\:%{{eif\\:trunc(mod({cs},6000)/100)\\:d\\:2}}"
        f".%{{eif\\:mod({cs},100)\\:d\\:2}}"
    )
    graph = ",".join(
        [
            f"select='{pick}'",
            "showinfo",  # logs one line per selected frame: the count of the frames the sheets hold
            f"crop={width}:{band}:0:{top}",
            f"scale={FRAME_WIDTH}:-2",
            f"pad=iw:ih+{LABEL_STRIP}:0:{LABEL_STRIP}:black",  # the label gets a strip of its own, over no lyric text
            f"drawtext=fontfile='{FONT_FILE}':text='{label}':x=6:y=3:fontsize=16:fontcolor=white",
            f"tile={COLUMNS}x{ROWS}:padding=2:color=black",
        ]
    )
    done = subprocess.run(
        ["ffmpeg", "-v", "info", "-nostats", "-y", "-i", video, "-vf", graph, "-fps_mode", "passthrough", "-q:v", "6"]
        + [os.path.join(out_dir, "sheet-%02d.jpg")],
        capture_output=True,
        text=True,
        timeout=TIMEOUT,
    )
    if done.returncode:
        raise RuntimeError(f"ffmpeg failed: {done.stderr[-500:]}")
    frames = len(_SHOWN.findall(done.stderr))
    if frames != len(moments):  # a short video stream or a low frame rate: expected.json would point at wrong cells
        raise RuntimeError(f"the sheets hold {frames} frames for {len(moments)} moments")
    sheets = sorted(glob.glob(os.path.join(out_dir, "sheet-*.jpg")))
    expected = [
        {
            "n": n + 1,
            "sheet": os.path.basename(sheets[n // PER_SHEET]),
            "row": n % PER_SHEET // COLUMNS + 1,
            "column": n % COLUMNS + 1,
            **_expected(at, lines, pause, screen),
        }
        for n, at in enumerate(moments)
    ]
    with open(os.path.join(out_dir, "expected.json"), "w", encoding="utf-8") as f:
        json.dump(
            {
                "reading": "frames left to right, then top to bottom; each frame is labelled #n m:ss.ss, n being the moment's number below",
                "moments": expected,
            },
            f,
            ensure_ascii=False,
            indent=1,
        )
    return sheets
