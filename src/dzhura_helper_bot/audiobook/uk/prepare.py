"""Chapter text ready to voice: abbreviations and numbers in words, stress marks (accentuk; where it
guessed, Wiktionary when it knows a single stress), the book's own stress dictionary on top. Saved to a .txt file, which can be edited by hand before the chapter
is (re)voiced."""

import hashlib
import json
import logging
import os
import re
import shutil
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from accentuk.assets import DEFAULT_CACHE_DIR as ACCENTUK_CACHE
from accentuk.assets import download_assets

from dzhura_helper_bot.audiobook.uk import stress_index as index_builder
from dzhura_helper_bot.audiobook.uk.abbreviations import expand_abbreviations
from dzhura_helper_bot.audiobook.uk.numbers import numbers_to_words

STRESS = "́"
DICTIONARY_HEADER = """# This book's stress dictionary: one word per line, with its stress, e.g. Глена́рван
# It overrides the automatic stresses. Write each form separately: Глена́рвана, Глена́рваном.
# Candidates are in «stress-check.txt». Re-voice finished chapters: /regen <number>.
"""
VOWELS = set("аеєиіїоуюяАЕЄИІЇОУЮЯ")
# Letters, each maybe with a stress mark after it; apostrophes and hyphens only between letters.
WORD = re.compile(rf"(?:[^\W\d_]{STRESS}?)+(?:[-'’ʼ](?:[^\W\d_]{STRESS}?)+)*")
# A dash with no spaces between words (a range, «50–60» in words): accentuk reads both as one word and
# stresses only the second, wrongly, so the dash gets spaces.
GLUED_DASH = re.compile(r"(?<=[^\W\d_])[–—](?=[^\W\d_])")

# accentuk statuses for words whose stress was guessed: picked the usual of several variants,
# derived from the ending (names), placed by default, or not found at all.
UNSURE = {"dictionary_default", "suffix", "default_position", "not_found"}
UNSURE_FILE = "unsure.json"  # in the text folder: chapter name → {"unsure", "homographs", "version", "sha"}
PREP_VERSION = 2  # raise it whenever the prepared text changes: saved texts of an older version are made again
# What the voice reads: Cyrillic letters, the stress mark, apostrophes, whitespace, ordinary punctuation.
# Anything else (digits, Latin letters, °, №...) is silently dropped by HolosTTS.
READABLE = re.compile(rf"[\u0400-\u04FF{STRESS}'’ʼ\s.,!?…;:–—\-«»„“”\"()]")
RULES = os.path.join(os.path.dirname(__file__), "stress_rules.txt")  # for every book

_accentor = None  # loaded on first use, not needed when the text is already saved
_index = None


def plain(word: str) -> str:
    """Lookup key: no stress marks, lowercase, one kind of apostrophe."""
    return re.sub("[’ʼ]", "'", word.replace(STRESS, "")).lower()


def load_dictionary(path: str) -> dict[str, str]:
    """One stressed word per line («Глена́рван»), # starts a comment."""
    if not os.path.exists(path):
        return {}
    words = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            word = line.split("#")[0].strip()
            if word:
                words[plain(word)] = word
    return words


def same_case(word: str, fixed: str) -> str:
    """`fixed` written the way `word` is: «Йому» → «Йому́», «ЙОМУ» → «ЙОМУ́»."""
    if len(word) > 1 and word.replace(STRESS, "").isupper():
        return fixed.upper()
    return fixed[0].upper() + fixed[1:] if word[0].isupper() else fixed


def load_stress(dictionary: str) -> dict[str, str]:
    """The stress rules for every book with the book's own dictionary on top."""
    return {**load_dictionary(RULES), **load_dictionary(dictionary)}


def apply_dictionary(text: str, dictionary: dict[str, str]) -> str:
    def fix(m: re.Match) -> str:
        fixed = dictionary.get(plain(m[0]))
        return same_case(m[0], fixed) if fixed else m[0]

    return WORD.sub(fix, text)


def stress_index() -> tuple[dict[str, list[str]], set[str]]:
    """Wiktionary stressed forms by plain word, and the lang-uk homograph list."""
    global _index
    if _index is None:
        _index = load_index()
    return _index


def load_index() -> tuple[dict[str, list[str]], set[str]]:
    """The index, built on first use (~320 MB download, a few minutes); without it when the build fails."""
    if not os.path.exists(index_builder.INDEX):
        print("Building the stress index from Wiktionary (once, a few minutes)", file=sys.stderr)
        try:
            index_builder.build()
        except Exception:  # noqa: BLE001  # the stresses are still placed by accentuk, only less exactly
            logging.exception("Building the stress index failed; going on without it")
            return {}, set()
    with open(index_builder.INDEX, encoding="utf-8") as f:
        data = json.load(f)
    return data["forms"], set(data["homographs"])


def ensure_stress_model() -> None:
    """Downloads accentuk's light model (~450 MB, once) when it is not in its cache."""
    if not (ACCENTUK_CACHE / "manifest.json").is_file():
        print("Downloading the stress model (once, ~450 MB)", file=sys.stderr)
        download_assets(light=True)


def prepare_text(text: str, dictionary: str) -> tuple[str, list[str], list[str]]:
    """The prepared text, its words with guessed stress, and its homographs (stress chosen by the
    sentence's meaning, worth checking). A guessed word Wiktionary knows with one stress gets that."""
    global _accentor
    if _accentor is None:
        from accentuk import Accentor

        ensure_stress_model()
        _accentor = Accentor(mode="light")
    source = GLUED_DASH.sub(r" \g<0> ", numbers_to_words(expand_abbreviations(text)))
    forms, listed = stress_index()
    parts, unsure, homographs, end = [], [], [], 0
    for token in _accentor.stress(source).tokens:
        word, key = token.output_text, plain(token.text)
        if sum(c in VOWELS for c in token.text) >= 2:
            variants = forms.get(key, [])
            # Wiktionary lists rare variants of common words (йо́го), so only guessed ones count.
            if key in listed or (len(variants) >= 2 and token.status in UNSURE):
                homographs.append(word)
            elif token.status in UNSURE and variants:
                word = same_case(token.text, variants[0])
            elif token.status in UNSURE:
                unsure.append(word)
        parts.append(source[end : token.start] + word)
        end = token.end
    parts.append(source[end:])
    return apply_dictionary("".join(parts), load_stress(dictionary)), unsure, homographs


def leftover_symbols(text: str) -> list[str]:
    """Distinct characters the voice would skip, in order of first appearance."""
    return list(dict.fromkeys(c for c in text if not READABLE.fullmatch(c)))


def read_records(path: str) -> dict[str, Any]:
    """The unsure.json records; a missing, unreadable or malformed file counts as empty."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def sha_of(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def is_stale(path: str, record: dict[str, object] | None) -> bool:
    """A saved text is made again when it was prepared by an older version (or before versions were
    recorded) and was not edited by hand since: its content still has the recorded hash."""
    if record is None or "sha" not in record:
        return True
    version = record.get("version")
    if isinstance(version, int) and version >= PREP_VERSION:
        return False
    return sha_of(Path(path).read_text(encoding="utf-8")) == record["sha"]


def prepare_file(text: str, path: str, dictionary: str) -> str:
    """Writes the prepared text to `path` unless it is already there and current; returns `path`.
    A saved text from an older PREP_VERSION that was not edited by hand is made again; the previous
    one stays as `<path>.old`. Written under a temporary name first, so a file with the final name
    is always complete. Its unsure words go to unsure.json next to it (one process prepares texts,
    so no races)."""
    unsure_path = os.path.join(os.path.dirname(path), UNSURE_FILE)
    words = read_records(unsure_path)
    name = os.path.basename(path)
    exists = os.path.exists(path)
    old = words.get(name)
    if exists and not is_stale(path, old if isinstance(old, dict) else None):
        return path
    prepared, unsure, homographs = prepare_text(text, dictionary)
    if exists:
        shutil.copyfile(path, f"{path}.old")
    with open(f"{path}.part", "w", encoding="utf-8") as f:
        f.write(prepared)
    os.replace(f"{path}.part", path)
    # The record goes after the text: after a crash in between, the new text sits next to the old record
    # (another sha), so it counts as hand-edited and is kept, never old text marked current.
    words[name] = {
        "unsure": unsure,
        "homographs": homographs,
        "version": PREP_VERSION,
        "sha": sha_of(prepared),
    }
    with open(unsure_path, "w", encoding="utf-8") as f:
        json.dump(words, f, ensure_ascii=False, indent=1)
    return path


def write_report(text_dir: str, path: str, dictionary: str) -> int:
    """Words of the book worth checking that are not in the book's dictionary yet, most frequent
    first: guessed stress, then homographs. Returns how many. Creates an empty book dictionary."""
    if not os.path.exists(dictionary):
        with open(dictionary, "w", encoding="utf-8") as f:
            f.write(DICTIONARY_HEADER)
    known = load_stress(dictionary)
    unsure_path = os.path.join(text_dir, UNSURE_FILE)
    records = read_records(unsure_path)
    # A list is the format before homographs were collected.
    chapters = [c if isinstance(c, dict) else {"unsure": c} for c in records.values()]
    guessed = Counter(w.lower() for c in chapters for w in c.get("unsure", []) if plain(w) not in known)
    homographs = Counter(w.lower() for c in chapters for w in c.get("homographs", []) if plain(w) not in known)
    variants: dict[str, list[str]] = {}  # plain word → its chosen stresses, most frequent first
    for word, _ in homographs.most_common():
        variants.setdefault(plain(word), []).append(word)
    with open(path, "w", encoding="utf-8") as f:
        f.write(
            "# Words whose stress was guessed: an unknown word or a name.\n"
            "# Write the wrong ones into «stresses.txt» next to this file, one word per line, with its stress: Глена́рван\n"
            "# Each form separately (Глена́рвана, Глена́рваном). After editing: /regen <chapter number>.\n\n"
        )
        for word, count in guessed.most_common():
            f.write(f"{word}  ×{count}\n")
        f.write(
            "\n# Homographs: the word has several stresses (за́мок/замо́к); shown is the one picked from the sentence's meaning.\n"
            "# Words read differently within the book come first. The dictionary changes a word in the whole book;\n"
            "# to fix one place, edit text/<chapter>.txt.\n\n"
        )
        # Words read two ways in the book first: one of the ways is likely wrong.
        for words in sorted(variants.values(), key=lambda ws: (len(ws) < 2, -sum(homographs[w] for w in ws))):
            f.write(" · ".join(f"{w} ×{homographs[w]}" for w in words) + "\n")
        # From the texts on disk, so a chapter fixed by hand drops out and old records need no refresh.
        left = {}
        for name in records:
            chapter = Path(text_dir, name)
            if chapter.is_file() and (symbols := leftover_symbols(chapter.read_text(encoding="utf-8"))):
                left[name] = symbols
        if left:
            f.write("\n# Symbols the voice skips (digits, Latin letters, signs): fix them in text/<chapter>.txt\n\n")
            for name, symbols in left.items():
                f.write(f"{name}: {' '.join(symbols)}\n")
    return len(guessed) + len(variants) + len(left)
