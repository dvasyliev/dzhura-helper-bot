"""ID3 tags for a voiced mp3, so a player shows the chapter, the book, the author, the track number and the cover."""

import io

from mutagen.id3 import APIC, ID3, TALB, TIT2, TPE1, TPE2, TRCK, ID3NoHeaderError

UTF8 = 3
FRONT_COVER = 3


def image_type(data: bytes) -> str | None:
    """The image's mime type by its first bytes (PNG, JPEG, GIF, WEBP), None for anything else."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def tag(mp3: bytes, *, title: str, track: int, album: str, artist: str | None, cover: bytes | None) -> bytes:
    """The mp3 with ID3v2.3 tags (title, track, album, and when given the author and the front cover when it is a PNG, JPEG, GIF or WEBP); tags already there are replaced."""
    out = io.BytesIO(mp3)
    try:
        ID3(out).delete(out)
    except ID3NoHeaderError:
        pass
    tags = ID3()
    tags.add(TIT2(encoding=UTF8, text=title))
    tags.add(TRCK(encoding=UTF8, text=str(track)))
    tags.add(TALB(encoding=UTF8, text=album))
    if artist:
        tags.add(TPE1(encoding=UTF8, text=artist))
        tags.add(TPE2(encoding=UTF8, text=artist))
    mime = image_type(cover) if cover else None
    if cover and mime:
        tags.add(APIC(encoding=UTF8, mime=mime, type=FRONT_COVER, desc="", data=cover))
    tags.save(out, v2_version=3)
    return out.getvalue()
