"""Singing with no lyrics line (ad-libs, wordless vocals): a line made of the words Whisper heard there."""

ADLIB_GAP = 1.0  # a longer silence between two heard words starts another line
ADLIB_WORDS = 8  # most words in one line
ADLIB_MIN_PROB = 0.3  # Whisper's words it was less sure of than this are hallucinations, not singing


def _lines_of(words: list[dict], singer: int) -> list[dict]:
    lines: list[list[dict]] = []
    for word in words:
        if lines and word["start"] - lines[-1][-1]["end"] <= ADLIB_GAP and len(lines[-1]) < ADLIB_WORDS:
            lines[-1].append(word)
        else:
            lines.append([word])
    return [
        {
            "text": " ".join(w["text"] for w in line),
            "lrc_start": None,
            "adlib": True,
            "singer": singer,
            "words": line,
        }
        for line in lines
    ]


def add_adlibs(lines: list[dict], spans: list[tuple[float, float]], heard: list[dict]) -> list[dict]:
    """The lines with, for each span of singing with no line, a line of the Whisper words (`heard`: text, start, end)
    that start in it and were not doubtful (`probability`; none counts as sure). Each ends by the span's end. Ad-lib lines of an earlier run are dropped first; `lines` itself comes back when there are none
    before and none after."""
    kept = [ln for ln in lines if not ln.get("adlib")]
    added: list[dict] = []
    for start, end in spans:
        before = [ln for ln in kept if ln["words"][0]["start"] < start]
        singer = before[-1]["singer"] if before else 0
        words = [
            {"text": h["text"], "start": h["start"], "end": min(max(h["end"], h["start"] + 0.1), end), "score": None}
            for h in heard
            if any(c.isalpha() for c in h["text"])
            and h.get("probability", 1.0) >= ADLIB_MIN_PROB
            and start - 0.1 <= h["start"] < end
        ]
        added += _lines_of(words, singer)
    if len(kept) == len(lines) and not added:
        return lines
    return sorted([*kept, *added], key=lambda ln: ln["words"][0]["start"])
