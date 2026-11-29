"""Burns the karaoke subtitles into the clip with ffmpeg (libass), fitting Telegram's 50 MB limit."""

import os
import subprocess

BACKGROUND = "drawbox=color=black@0.5:t=fill"  # a 50 % black veil over the clip, so the lyrics stand out
LIMIT = 49 * 1024 * 1024
AUDIO_BITRATE = 160_000
# One x264 encode of a full-length clip on a laptop: minutes normally; 2 hours only catches a hung ffmpeg.
ENCODE_TIMEOUT = 2 * 60 * 60


def render(
    ass_path: str,
    audio: str,
    out: str,
    duration: float,
    *,
    count_in: tuple[float, list[float]] = (0.0, []),
    widen: str = "",
) -> tuple[str, str]:
    """(Telegram video, full-quality video): the same file unless the full one is over Telegram's limit,
    then it is kept as «<name> (HQ).mp4» for YouTube. `audio` is "clip" for the clip's own sound, or a wav path (the music stem).
    `ass_path` sits in the song's folder, next to `clip.mp4`.
    `count_in`: (seconds of silence on the first frame before the clip, times of metronome clicks over it, one per
    beat); `duration` includes the pause. `widen`: the filter that makes a narrow clip landscape (frame.widen_filter)."""
    pause, clicks = count_in
    clip = os.path.abspath(os.path.join(os.path.dirname(ass_path), "clip.mp4"))
    inputs = ["-i", clip] if audio == "clip" else ["-i", clip, "-i", os.path.abspath(audio)]
    sound = "0:a" if audio == "clip" else "1:a"
    out = os.path.abspath(out)
    pad = f"tpad=start_duration={pause}:start_mode=clone," if pause else ""
    pad += f"{widen}," if widen else ""
    ticks = [f"sine=f=1800:d=0.05,adelay={round(t * 1000)}:all=1[c{i}];" for i, t in enumerate(clicks)]
    mix = "".join(f"[c{i}]" for i in range(len(ticks)))
    sound_graph = f"[{sound}]adelay={round(pause * 1000)}:all=1[s];{''.join(ticks)}[s]{mix}amix=inputs={len(ticks) + 1}:duration=first:normalize=0[a]"
    audio_args = ["-filter_complex", sound_graph, "-map", "[a]"] if pause else ["-map", sound]

    def encode(video_args: list[str], out: str) -> None:
        tmp = out + ".part.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-y",
                *inputs,
                "-map",
                "0:v",
                *audio_args,
                "-vf",
                f"{pad}{BACKGROUND},ass={os.path.basename(ass_path)}",
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                *video_args,
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-movflags",
                "+faststart",
                "-shortest",
                tmp,
            ],
            check=True,
            timeout=ENCODE_TIMEOUT,
            cwd=os.path.dirname(
                os.path.abspath(ass_path)
            ),  # a bare file name: no filtergraph escaping of «'» in song names
        )
        os.replace(tmp, out)

    # The full-quality render goes to the HQ name first, so an older video at `out` stays until its replacement is ready.
    full = out[: -len(".mp4")] + " (HQ).mp4"
    encode(["-crf", "22"], full)
    if os.path.getsize(full) <= LIMIT:
        os.replace(full, out)
        full = out
    else:
        kbps = int((LIMIT * 8 / duration - AUDIO_BITRATE) * 0.95 / 1000)
        encode(["-b:v", f"{kbps}k", "-maxrate", f"{kbps}k", "-bufsize", f"{kbps * 2}k"], out)
    return out, full
