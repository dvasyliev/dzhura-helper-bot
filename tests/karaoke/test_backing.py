import numpy as np
import soundfile as sf

from dzhura_helper_bot.karaoke.backing import FADE, gate_frames, mix_backing

SR = 44100
SECONDS = 20


def spans_to_voiced(spans: list[tuple[float, float]], seconds: int = SECONDS) -> np.ndarray:
    """One bool per 1/20 s: true inside the spans."""
    voiced = np.zeros(seconds * 20, dtype=bool)
    for start, end in spans:
        voiced[round(start * 20) : round(end * 20)] = True
    return voiced


def line(start: float, end: float) -> dict:
    return {"text": "x", "words": [{"start": start, "end": end}]}


def write_stems(
    work, voice_spans: list[tuple[float, float]], vocals_short: int = 0, level: float = 0.3, constant: bool = False
) -> tuple[str, str]:
    """A 20 s stereo song: low noise as the music, a 440 Hz sine (or a constant) as the voice inside the spans."""
    stems = work / "stems"
    stems.mkdir()
    t = np.arange(SR * SECONDS) / SR
    voice = np.ones_like(t) if constant else np.sin(2 * np.pi * 440 * t)
    mask = np.zeros_like(t)
    for start, end in voice_spans:
        mask[int(start * SR) : int(end * SR)] = 1
    vocals = np.stack([voice * mask * level] * 2, axis=1)[: len(t) - vocals_short]
    music = np.random.default_rng(0).uniform(-0.01, 0.01, (len(t), 2))
    sf.write(stems / "vocals.wav", vocals, SR, subtype="FLOAT")
    sf.write(stems / "music.wav", music, SR, subtype="FLOAT")
    return str(stems / "vocals.wav"), str(stems / "music.wav")


def dbfs(x: np.ndarray) -> float:
    return 20 * np.log10(np.sqrt(np.mean(x**2)) + 1e-12)


def test_voice_inside_a_line_is_cut_and_before_it_kept(tmp_path) -> None:
    vocals, music = write_stems(tmp_path, [(0, 4), (6, 9)])

    mix = mix_backing(str(tmp_path), [line(6.0, 9.0)], vocals, music)

    added = sf.read(mix.path)[0] - sf.read(music)[0]
    assert dbfs(added[1 * SR : 3 * SR]) > -30
    assert dbfs(added[int(6.0 * SR) : 9 * SR]) < -60
    assert mix.path == str(tmp_path / "stems" / "karaoke.wav")
    assert mix.cut == []


def test_short_gap_between_lines_stays_closed() -> None:
    open_, _ = gate_frames([line(2.0, 4.0), line(5.3, 6.0)], spans_to_voiced([(0, 20)]))

    assert not open_[int(1.4 * 20) : int(6.2 * 20)].any()


def test_long_untexted_voice_is_cut_and_reported() -> None:
    voiced = spans_to_voiced([(0, 2), (3, 5), (6, 8), (9, 10)])

    open_, cut = gate_frames([line(15.0, 17.0)], voiced)

    assert len(cut) == 1
    assert abs(cut[0][0] - 0.0) < 0.1
    assert abs(cut[0][1] - 10.0) < 0.1
    assert not open_[: 10 * 20].any()


def test_untexted_voice_of_8_s_or_less_stays() -> None:
    open_, cut = gate_frames([line(15.0, 17.0)], spans_to_voiced([(0, 7.5)]))

    assert cut == []
    assert open_[int(0.5 * 20) : int(7.0 * 20)].all()


def test_untexted_voice_either_side_of_a_line_is_not_added_up() -> None:
    voiced = spans_to_voiced([(2, 7), (9, 14)])  # 5 s each, 10 s together, a line between them

    open_, cut = gate_frames([line(8.0, 8.2)], voiced)

    assert cut == []
    assert open_[2 * 20 : 7 * 20].all()
    assert open_[9 * 20 : 14 * 20].all()


def test_silent_vocals_give_the_music(tmp_path) -> None:
    vocals, music = write_stems(tmp_path, [])

    mix = mix_backing(str(tmp_path), [line(6.0, 9.0)], vocals, music)

    assert np.abs(sf.read(mix.path)[0] - sf.read(music)[0]).max() < 1e-4
    assert mix.kept == 0.0


def test_stems_a_few_samples_apart(tmp_path) -> None:
    vocals, music = write_stems(tmp_path, [(0, 4)], vocals_short=10)

    mix = mix_backing(str(tmp_path), [line(6.0, 9.0)], vocals, music)

    assert len(sf.read(mix.path)[0]) == len(sf.read(music)[0])


def test_gate_has_no_step(tmp_path) -> None:
    vocals, music = write_stems(tmp_path, [(0, 20)], constant=True, level=0.5)

    mix = mix_backing(str(tmp_path), [line(6.0, 9.0), line(12.0, 14.0)], vocals, music)

    gate = (sf.read(mix.path)[0][:, 0] - sf.read(music)[0][:, 0]) / 0.5
    assert gate.max() > 0.99
    assert gate.min() < 0.01
    assert np.abs(np.diff(gate)).max() < 1 / (FADE * SR) * 1.5
