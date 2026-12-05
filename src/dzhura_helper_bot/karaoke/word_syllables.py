"""A word's text cut into syllables, one per vowel: the syllables the subtitles fill one by one."""

import re

SYLLABLE = re.compile(r"[аеєиіїоуюяёыэ]|[aeiouy]+")  # a Cyrillic vowel each, a run of Latin vowels
_SOFT = "'’ʼь"  # an apostrophe or a soft sign goes with the consonant before it


def pieces(text: str) -> list[str]:
    """The syllables of a word, one per vowel, joined back equal to `text`: each next syllable starts at the consonant
    before its vowel (with an apostrophe or a soft sign after it); two vowels in a row part between them."""
    found = list(SYLLABLE.finditer(text.lower()))
    cuts = []
    for before, vowel in zip(found, found[1:]):
        at = vowel.start()
        while at - 1 >= before.end() and text[at - 1].lower() in _SOFT:
            at -= 1
        if at - 1 >= before.end() and text[at - 1].isalpha():
            at -= 1
        cuts.append(at)
    edges = [0, *cuts, len(text)]
    return [text[a:b] for a, b in zip(edges, edges[1:])]
