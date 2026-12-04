"""Each feature's Python libraries sit in its own extra; the bot installs only the extras it needs."""

import ast
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "src" / "dzhura_helper_bot"

# A unit's code may import what core and its extra install; `None` means core only.
UNIT_EXTRA = {
    "audiobook": "audiobook",
    "karaoke": "karaoke",
    "summary": "summary",
    "translate": "translate",
    "book": "pdf",
    "video": None,
    "shared": None,
}
SENTINEL = {
    "audiobook": "holos-tts-mlx",
    "karaoke": "audio-separator",
    "summary": "mlx-whisper",
    "translate": "spacy",
    "pdf": "docling",
}
# Import name -> distribution name, where they differ.
DISTRIBUTION = {
    "holos_mlx": "holos-tts-mlx",
    "audio_separator": "audio-separator",
    "ctc_forced_aligner": "ctc-forced-aligner",
    "ipa_uk": "ipa-uk",
    "yt_dlp": "yt-dlp",
    "curl_cffi": "curl-cffi",
    "PIL": "pillow",
    "sklearn": "scikit-learn",
    "mlx_audio": "mlx-audio",
    "mlx_whisper": "mlx-whisper",
    "docling_core": "docling-core",
    "huggingface_hub": "huggingface-hub",
}


def normalise(requirement: str) -> str:
    name = re.split(r"[\[<>=!~ ;@]", requirement, maxsplit=1)[0]
    return re.sub(r"[-_.]+", "-", name).lower()


def declared() -> tuple[set[str], dict[str, set[str]]]:
    project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
    core = {normalise(r) for r in project["dependencies"]}
    extras = {n: {normalise(r) for r in rs} for n, rs in project.get("optional-dependencies", {}).items()}
    return core, extras


def own_module(name: str) -> Path | None:
    """The file of a `dzhura_helper_bot.<unit>...` module, if it is one."""
    base = PACKAGE.joinpath(*name.split(".")[1:])
    return next((f for f in (base.with_suffix(".py"), base / "__init__.py") if f.is_file()), None)


def third_party(path: Path, seen: set[Path]) -> set[str]:
    """The libraries `path` imports, also through the project's own modules it imports (other units too)."""
    if path in seen:
        return set()
    seen.add(path)
    names: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            modules = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            modules = [node.module, *(f"{node.module}.{a.name}" for a in node.names)]
        else:
            continue
        for module in modules:
            if module.split(".")[0] != "dzhura_helper_bot":
                names.add(module.split(".")[0])
            elif (own := own_module(module)) is not None:
                names |= third_party(own, seen)
    return {n for n in names if n not in sys.stdlib_module_names}


def imported(unit: str) -> set[str]:
    seen: set[Path] = set()
    return set().union(*(third_party(path, seen) for path in (PACKAGE / unit).rglob("*.py")))


def test_unit_imports_are_in_core_or_its_extras() -> None:
    core, extras = declared()
    for unit, extra in UNIT_EXTRA.items():
        allowed = core | (extras[extra] if extra else set())
        missing = {n for n in imported(unit) if normalise(DISTRIBUTION.get(n, n)) not in allowed}
        assert not missing, f"{unit} imports {sorted(missing)}, not in core or the {extra} extra"


def test_each_extra_has_a_sentinel_package() -> None:
    _, extras = declared()
    assert set(extras) == set(SENTINEL)
    for extra, package in SENTINEL.items():
        assert package in extras[extra]
