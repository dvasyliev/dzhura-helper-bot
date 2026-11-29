"""A landscape frame for a square or narrow picture: the picture in the middle, a blurred, enlarged copy at the sides."""

import numpy as np

WIDE = 16 / 9
SLACK = 0.02  # a frame this close to 16:9 is left as it is
FLAT = 12  # of 255 per channel: a bar column stays this close to the edge colour
BLUR = "gblur=sigma=30,eq=brightness=-0.1"


def wide_size(width: int, height: int) -> tuple[int, int]:
    """The landscape size of a width×height frame: the same height, the width of 16:9 (even); a wide frame stays."""
    if width / height >= WIDE * (1 - SLACK):
        return width, height
    return round(height * WIDE / 2) * 2, height


def content_columns(img: np.ndarray) -> tuple[int, int]:
    """(first, end) columns of the picture inside flat side bars of one colour; the whole width when it has none."""
    width = img.shape[1]

    def flat(x: int, edge: np.ndarray) -> bool:
        return bool(np.abs(img[:, x] - edge).max() < FLAT)

    left_edge, right_edge = img[:, 0].mean(axis=0), img[:, -1].mean(axis=0)
    left = next((x for x in range(width) if not flat(x, left_edge)), width)
    right = next((x for x in range(width) if not flat(width - 1 - x, right_edge)), width)
    if left + right >= width:  # a flat picture: nothing to cut
        return 0, width
    return left, width - right


def widen_filter(width: int, height: int) -> str:
    """An ffmpeg filtergraph from width×height to its wide size, ending in a chain a filter can follow; "" when wide."""
    out_w, out_h = wide_size(width, height)
    if (out_w, out_h) == (width, height):
        return ""
    return (
        f"split[wa][wb];[wa]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
        f"crop={out_w}:{out_h},{BLUR}[wbg];[wbg][wb]overlay=(W-w)/2:(H-h)/2"
    )
