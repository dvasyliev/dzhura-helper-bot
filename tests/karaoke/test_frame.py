import numpy as np

from dzhura_helper_bot.karaoke.frame import content_columns, wide_size, widen_filter


def test_square_becomes_wide() -> None:
    assert wide_size(720, 720) == (1280, 720)


def test_tall_becomes_wide() -> None:
    assert wide_size(405, 720) == (1280, 720)


def test_wide_stays() -> None:
    assert wide_size(1280, 720) == (1280, 720)
    assert wide_size(1270, 720) == (1270, 720)  # within 2 % of 16:9


def bars_image(bar: int) -> np.ndarray:
    rng = np.random.default_rng(1)
    img = rng.uniform(0, 255, (180, 320, 3))
    img[:, :bar] = (60, 40, 45)
    img[:, 320 - bar :] = (60, 40, 45)
    return img


def test_flat_side_bars_are_cut() -> None:
    assert content_columns(bars_image(70)) == (70, 250)


def test_picture_without_bars_is_whole() -> None:
    assert content_columns(bars_image(0)) == (0, 320)


def test_flat_picture_is_whole() -> None:
    assert content_columns(np.full((180, 320, 3), 128.0)) == (0, 320)


def test_filter_only_when_widened() -> None:
    assert widen_filter(1280, 720) == ""
    f = widen_filter(720, 720)
    assert "gblur" in f and "overlay" in f and "1280" in f
