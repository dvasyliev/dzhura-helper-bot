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
    versions: list[tuple[str, str]],
    duration: float,
    *,
    count_in: tuple[float, list[float]] = (0.0, []),
    widen: str = "",
) -> list[tuple[str, str]]:
    """(Telegram video, full-quality video) for each (audio, out) version: the same file unless the full one is over
    Telegram's limit, then it is kept as «<name> (HQ).mp4» for YouTube. An audio is "clip" for the clip's own sound, or
    a wav path (the music stem). The versions differ only in sound, so the picture is encoded once and each sound is
    put over it. `ass_path` sits in the song's folder, next to `clip.mp4`.
    `count_in`: (seconds of silence on the first frame before the clip, times of metronome clicks over it, one per
    beat); `duration` includes the pause. `widen`: the filter that makes a narrow clip landscape (frame.widen_filter)."""
    pause, clicks = count_in
    folder = os.path.dirname(os.path.abspath(ass_path))
    clip = os.path.join(folder, "clip.mp4")
    pad = f"tpad=start_duration={pause}:start_mode=clone," if pause else ""
    pad += f"{widen}," if widen else ""
    ticks = [f"sine=f=1800:d=0.05,adelay={round(t * 1000)}:all=1[c{i}];" for i, t in enumerate(clicks)]
    mix = "".join(f"[c{i}]" for i in range(len(ticks)))
    sound_graph = f"[1:a]adelay={round(pause * 1000)}:all=1[s];{''.join(ticks)}[s]{mix}amix=inputs={len(ticks) + 1}:duration=first:normalize=0[a]"
    audio_args = ["-filter_complex", sound_graph, "-map", "[a]"] if pause else ["-map", "1:a"]

    def ffmpeg(args: list[str]) -> None:
        # Run in the song's folder: a bare file name needs no filtergraph escaping of «'» in song names.
        subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True, timeout=ENCODE_TIMEOUT, cwd=folder)

    def picture(video_args: list[str], name: str) -> str:
        """The clip under the veil and the lyrics, without sound."""
        path = os.path.join(folder, name)
        vf = f"{pad}{BACKGROUND},ass={os.path.basename(ass_path)}"
        ffmpeg(["-i", clip, "-map", "0:v", "-vf", vf, "-c:v", "libx264", "-preset", "medium", *video_args, "-an", path])
        return path

    def mux(video: str, audio: str, out: str) -> None:
        tmp = out + ".part.mp4"
        sound = clip if audio == "clip" else os.path.abspath(audio)
        ffmpeg(
            ["-i", video, "-i", sound, "-map", "0:v", *audio_args, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k"]
            + ["-movflags", "+faststart", "-shortest", tmp]
        )
        os.replace(tmp, out)

    made: list[tuple[str, str]] = []
    pictures = [picture(["-crf", "22"], ".picture.mp4")]
    try:
        for audio, out in versions:
            out = os.path.abspath(out)
            # The full-quality video goes to the HQ name first, so an older video at `out` stays until its replacement is ready.
            full = out[: -len(".mp4")] + " (HQ).mp4"
            mux(pictures[0], audio, full)
            if os.path.getsize(full) <= LIMIT:
                os.replace(full, out)
                full = out
            else:
                if len(pictures) == 1:
                    kbps = int((LIMIT * 8 / duration - AUDIO_BITRATE) * 0.95 / 1000)
                    fit = ["-b:v", f"{kbps}k", "-maxrate", f"{kbps}k", "-bufsize", f"{kbps * 2}k"]
                    pictures.append(picture(fit, ".picture-small.mp4"))
                mux(pictures[1], audio, out)
            made.append((out, full))
    finally:
        for path in pictures:
            os.remove(path)
    return made
