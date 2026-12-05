"""How well Gemini hears where a sung word starts, before it judges disputed words in a song.

For each place a song was lit wrong (the cases the snapshot tests hold, with their truth), Gemini gets a few seconds of
the vocals and three candidate start times: the truth, the wrong time we lit, and a decoy; it picks one. Nothing says
which candidate came from where. Prints each pick and the score.

    npm run karaoke:judge-probe -- [--model gemini-3.5-flash-lite]
"""

import argparse
import os
import random
import subprocess
from dataclasses import dataclass
from pathlib import Path

from dzhura_helper_bot.shared.gemini import MODEL, ask_about_audio

SONGS = Path("data/karaoke")
LEAD = 1.5  # seconds of the clip before the earliest candidate
TAIL = 2.5  # seconds of the clip after the latest one
GAP = 0.3  # the decoy is at least this far from the other two
LETTERS = "ABC"
SCHEMA = {
    "type": "object",
    "properties": {"choice": {"type": "string", "enum": list(LETTERS)}, "reason": {"type": "string"}},
    "required": ["choice", "reason"],
}


@dataclass(frozen=True)
class Case:
    song: str  # the song's folder in data/karaoke
    line: str  # the lyric line sung there
    word: str  # the word whose start is asked
    truth: float  # where it is sung, in seconds of the song
    wrong: float  # where it was lit


CASES = [
    Case("DAMNITSKYI - Комети", "З землі тікаєш в космос, щоб забути проблеми", "З", 104.8, 103.1),
    Case("IVAN LIULENOV - ІКОНА", "Просто знай", "Просто", 140.38, 141.48),
    Case("IVAN LIULENOV, DAMNITSKYI - ТЕХНО", "А ми з хлопцями не знали що це", "А", 3.88, 4.26),
    Case("IVAN LIULENOV, DAMNITSKYI - ТЕХНО", "А я був осторонь і алкоголь зі сльозами змішав", "А", 10.37, 10.74),
    Case("IVAN LIULENOV, DAMNITSKYI - ТЕХНО", "Вона любила техно", "Вона", 15.98, 14.88),
    Case("IVAN LIULENOV, DAMNITSKYI - ТЕХНО", "Зі сльозами змішав", "Зі", 28.35, 30.18),
    Case("IVAN LIULENOV, DAMNITSKYI - ШОВКОВИЦЯ", "Ой, йо-йо-йой", "Ой", 5.45, 7.64),
    Case("IVAN LIULENOV, DAMNITSKYI - ШОВКОВИЦЯ", "Рана ніяк не загоїться", "ніяк", 90.3, 94.1),
    Case("alyona alyona, Jerry Heil - Teresa & Maria", "У-у-у-у-у", "У-у-у-у-у", 34.1, 36.9),
    Case("alyona alyona, Jerry Heil - Teresa & Maria", "З нами мама Тереза й Діва Марія", "З", 67.8, 66.5),
    Case("Шугар, Настя Борщ - Онліфанс", "А ти роками робиш всім лате", "А", 18.28, 18.95),
]


def decoy_time(case: Case) -> float:
    """A third candidate, as far around the truth as the wrong time, at a place fixed per case."""
    rng = random.Random(f"{case.song}{case.truth}")
    spread = abs(case.wrong - case.truth) + 1.0
    while True:
        t = round(case.truth + rng.uniform(-spread, spread), 2)
        if t >= 0 and min(abs(t - case.truth), abs(t - case.wrong)) >= GAP:
            return t


def clip_cut(song: str, start: float, end: float) -> bytes:
    """The vocals from `start` to `end` seconds, as a 16 kHz mono WAV."""
    vocals = SONGS / song / "stems" / "vocals.wav"
    command = ["ffmpeg", "-v", "error", "-ss", f"{start:.2f}", "-t", f"{end - start:.2f}", "-i", str(vocals)]
    command += ["-ac", "1", "-ar", "16000", "-f", "wav", "pipe:1"]
    return subprocess.run(command, capture_output=True, check=True, timeout=60).stdout


def question_text(case: Case, length: float, times: list[float]) -> str:
    choices = "\n".join(f"{letter}: {t:.2f} s" for letter, t in zip(LETTERS, times, strict=True))
    return (
        f"This is a {length:.1f}-second clip of the isolated vocal track of a Ukrainian song. "
        f"The lyric line sung in it: «{case.line}».\n"
        f"When does the singer start the word «{case.word}» of this line? Candidate start times, in seconds from "
        f"the start of the clip:\n{choices}\n"
        "Pick the candidate closest to the moment the voice begins that word, and say in one sentence what you hear."
    )


def case_judge(key: str, model: str, case: Case) -> tuple[str, str]:
    """What the candidate Gemini picked is (`truth`, `wrong` or `decoy`), and its reason."""
    named = sorted([(case.truth, "truth"), (case.wrong, "wrong"), (decoy_time(case), "decoy")])
    start = max(0.0, named[0][0] - LEAD)
    end = named[-1][0] + TAIL
    times = [round(t - start, 2) for t, _ in named]
    answer = ask_about_audio(
        key, clip_cut(case.song, start, end), "audio/wav", question_text(case, end - start, times), SCHEMA, model=model
    )
    return named[LETTERS.index(answer["choice"])][1], answer["reason"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default=MODEL, help=f"the Gemini model (default {MODEL})")
    args = parser.parse_args()
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise SystemExit("GEMINI_API_KEY is not set: add it to .env (https://aistudio.google.com/apikey)")
    picks = []
    for case in CASES:
        picked, reason = case_judge(key, args.model, case)
        picks.append(picked)
        mark = "✓" if picked == "truth" else "✗"
        print(f"{mark} {case.song.split(' - ')[-1]} «{case.word}» {case.truth}: {picked} — {reason}", flush=True)
    print(f"\n{args.model}: {picks.count('truth')}/{len(picks)} right, {picks.count('wrong')} took the wrong time")


if __name__ == "__main__":
    main()
