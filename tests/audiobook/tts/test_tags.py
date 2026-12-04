import io
import subprocess

import numpy as np
from mutagen.id3 import ID3

from dzhura_helper_bot.audiobook.tts import audio
from dzhura_helper_bot.audiobook.tts.tags import tag

RATE = 24000


def decode(data: bytes) -> np.ndarray:
    pcm = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", "8000", "pipe:1"],
        input=data,
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(pcm, dtype=np.int16)


def tone() -> bytes:
    """One second of a 440 Hz tone, as an mp3."""
    t = np.arange(RATE) / RATE
    return audio.master(audio.to_wav([(0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)], RATE), 1.0)


def test_tag_writes_the_fields() -> None:
    data = tag(tone(), title="007. Риба-молот", track=7, album="Книга", artist="Автор", cover=b"\xff\xd8\xffjpeg")
    tags = ID3(io.BytesIO(data))
    assert tags.version == (2, 3, 0)
    assert tags["TIT2"].text == ["007. Риба-молот"]
    assert tags["TRCK"].text == ["7"]
    assert tags["TALB"].text == ["Книга"]
    assert tags["TPE1"].text == ["Автор"]
    assert tags["TPE2"].text == ["Автор"]
    assert tags["APIC:"].data == b"\xff\xd8\xffjpeg"
    assert tags["APIC:"].type == 3


def test_no_author_no_cover_writes_no_artist_or_picture() -> None:
    tags = ID3(io.BytesIO(tag(tone(), title="t", track=1, album="a", artist=None, cover=None)))
    assert not tags.getall("TPE1") and not tags.getall("TPE2") and not tags.getall("APIC")


def test_tagging_again_replaces_the_tags() -> None:
    once = tag(tone(), title="old", track=1, album="a", artist="x", cover=None)
    tags = ID3(io.BytesIO(tag(once, title="new", track=2, album="a", artist=None, cover=None)))
    assert tags["TIT2"].text == ["new"] and not tags.getall("TPE1")


def test_audio_still_decodes_after_tagging() -> None:
    plain = tone()
    tagged = tag(plain, title="t", track=1, album="a", artist="b", cover=b"x" * 5000)
    assert abs(len(decode(tagged)) - len(decode(plain))) <= 400  # 50 ms at 8 kHz


def cover_type(cover: bytes) -> str | None:
    pictures = ID3(io.BytesIO(tag(tone(), title="t", track=1, album="a", artist=None, cover=cover))).getall("APIC")
    return pictures[0].mime if pictures else None


def test_cover_type_is_found_by_its_first_bytes() -> None:
    assert cover_type(b"\x89PNG\r\n\x1a\nrest") == "image/png"
    assert cover_type(b"\xff\xd8\xff\xe0rest") == "image/jpeg"
    assert cover_type(b"GIF89arest") == "image/gif"
    assert cover_type(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"


def test_an_unknown_cover_writes_no_picture() -> None:
    assert cover_type(b"<html>not an image</html>") is None
