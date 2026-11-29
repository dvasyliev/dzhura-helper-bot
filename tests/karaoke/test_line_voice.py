import numpy as np

from dzhura_helper_bot.karaoke.voice import windows

SR = 44100


def test_windows_split() -> None:
    parts = windows(np.zeros(SR * 20), SR, 2.0, 11.0)
    assert [len(w) for w in parts] == [4 * SR, 4 * SR, SR]


def test_short_tail_is_dropped() -> None:
    assert [len(w) for w in windows(np.zeros(SR * 20), SR, 0.0, 8.5)] == [4 * SR, 4 * SR]


def test_short_slice_is_one_window() -> None:
    assert [len(w) for w in windows(np.zeros(SR * 5), SR, 0.0, 2.5)] == [int(2.5 * SR)]
