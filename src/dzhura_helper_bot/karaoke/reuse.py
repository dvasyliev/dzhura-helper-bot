"""Which steps of a song can be reused: each step keeps the key of the inputs it was last made from in steps.json,
so a second run redoes a step only when its key changed (other lyrics, another language, a change to the step's code).
"""

import hashlib
import json
import os
from types import ModuleType

STEPS = "steps.json"


def step_key(*parts: object) -> str:
    """A hash of the step's inputs: any JSON-able values."""
    text = json.dumps(parts, ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha256(text.encode()).hexdigest()


def code(module: ModuleType) -> str:
    """The module's source, so a key changes when the step's code does."""
    with open(module.__file__ or "", encoding="utf-8") as f:
        return f.read()


def stamp(path: str) -> tuple[int, int]:
    """A file's size and modification time: changes when the file is made again."""
    info = os.stat(path)
    return info.st_size, info.st_mtime_ns


def _read(work: str) -> dict[str, str]:
    path = os.path.join(work, STEPS)
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def remembered(work: str, step: str, key: str) -> bool:
    """Whether the step was last made from these inputs."""
    return _read(work).get(step) == key


def remember(work: str, step: str, key: str) -> None:
    steps = _read(work) | {step: key}
    with open(os.path.join(work, STEPS), "w", encoding="utf-8") as f:
        json.dump(steps, f, indent=1)
