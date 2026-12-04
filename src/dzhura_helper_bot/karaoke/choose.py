"""Asks Claude which of several lyrics texts is the song that was sung: the same `claude -p` run as src/lib/claude."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

TIMEOUT = 180
FAILED = -1  # what ask_claude returns when claude gave no usable answer: not the same as «none is right» (None)
PROMPT = Path(__file__).with_name("choose.md")


def parse_pick(reply: str, count: int) -> int | None:
    """The 0-based index of the first {"pick": N} in the reply, N from 1 to count; None for null, a bad N or no pick."""
    for found in re.finditer(r"\{[^{}]*\}", reply):
        try:
            pick = json.loads(found.group()).get("pick")
        except (json.JSONDecodeError, AttributeError):
            continue
        if isinstance(pick, int) and not isinstance(pick, bool) and 1 <= pick <= count:
            return pick - 1
        return None
    return None


def ask_claude(heard: str, texts: list[str]) -> int | None:
    """The 0-based index of the text Claude says is the lyrics; None when it says none is; FAILED when claude fails or
    its reply cannot be read (one line to stderr)."""
    text = f"Heard:\n{heard}\n\n" + "\n\n".join(f"Text {n}:\n{t}" for n, t in enumerate(texts, 1))
    env = {k: v for k, v in os.environ.items() if k != "ANTHROPIC_API_KEY"}  # the subscription, not the API
    args = [
        "claude", "-p", "--model", "sonnet", "--tools", "", "--no-session-persistence", "--output-format", "json",
        "--system-prompt-file", str(PROMPT), "--disable-slash-commands", "--strict-mcp-config", "--setting-sources", "",
    ]  # fmt: skip
    try:
        done = subprocess.run(args, input=text, env=env, capture_output=True, text=True, timeout=TIMEOUT, check=False)
        if done.returncode:
            raise RuntimeError(f"exit {done.returncode}: {done.stderr.strip()[:200]}")
        output = json.loads(done.stdout)
        if output.get("is_error"):
            raise RuntimeError(str(output.get("result"))[:200])
        reply = output.get("result") or ""
        pick = parse_pick(reply, len(texts))
        if pick is None and not re.search(r'\{\s*"pick"\s*:\s*null\s*\}', reply):
            raise RuntimeError(f"no pick in the reply: {reply[:200]}")
        return pick
    except (OSError, subprocess.SubprocessError, RuntimeError, ValueError, AttributeError) as error:
        print(f"claude could not choose the lyrics: {error or type(error).__name__}", file=sys.stderr)
        return FAILED
