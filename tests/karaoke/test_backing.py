import numpy as np
import soundfile as sf

from dzhura_helper_bot.karaoke.backing import (
    FADE,
    backing_spans,
    gate_frames,
    mix_backing,
    mix_brackets,
    split_backing,
)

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


def sung(text: str, *times: tuple[float, float]) -> dict:
    """A lyric line whose words, one per word of `text`, have the given (start, end) times."""
    words = [{"text": t, "start": s, "end": e, "score": 0.9} for t, (s, e) in zip(text.split(), times, strict=True)]
    return {"text": text, "words": words, "singer": 1}


def test_split_backing_moves_the_bracketed_echo_out_of_the_line() -> None:
    lines = split_backing([sung("Я Адам (Я Адам)", (1, 2), (2, 3), (3.1, 3.5), (3.5, 4))])

    assert [(l["text"], [w["text"] for w in l["words"]]) for l in lines] == [("Я Адам", ["Я", "Адам"])]
    assert lines[0]["backing"] == [
        {"text": "(Я", "start": 3.1, "end": 3.5},
        {"text": "Адам)", "start": 3.5, "end": 4},
    ]
    assert lines[0]["singer"] == 1


def test_split_backing_cuts_a_group_from_the_end_of_a_line_of_words() -> None:
    lines = split_backing([sung("Ти мій кайф (Вона ікона, я ніколи)", *[(i, i + 1) for i in range(7)])])

    assert lines[0]["text"] == "Ти мій кайф"
    assert [w["text"] for w in lines[0]["words"]] == ["Ти", "мій", "кайф"]
    assert len(lines[0]["backing"]) == 4


def test_split_backing_gives_an_all_bracket_line_to_the_line_before() -> None:
    lines = split_backing(
        [sung("Раз два", (1, 2), (2, 3)), sung("(Думки про неї)", (4, 5), (5, 6), (6, 7)), sung("Три", (8, 9))]
    )

    assert [l["text"] for l in lines] == ["Раз два", "Три"]
    assert [w["text"] for w in lines[0]["backing"]] == ["(Думки", "про", "неї)"]
    assert "backing" not in lines[1]


def test_split_backing_gives_a_first_all_bracket_line_to_the_next() -> None:
    lines = split_backing([sung("(Ей)", (1, 2)), sung("Раз", (3, 4))])

    assert [l["text"] for l in lines] == ["Раз"]
    assert lines[0]["backing"] == [{"text": "(Ей)", "start": 1, "end": 2}]


def test_split_backing_leaves_a_line_without_brackets_and_square_labels_alone() -> None:
    plain = [sung("Раз два", (1, 2), (2, 3)), sung("[Приспів] три", (4, 5), (5, 6))]

    assert split_backing(plain) == plain


def test_split_backing_keeps_the_lines_when_every_one_is_backing() -> None:
    only = [sung("(Ей)", (1, 2))]

    assert split_backing(only) == only


def test_split_backing_twice_changes_nothing() -> None:
    once = split_backing(
        [sung("Я Адам (Я Адам)", (1, 2), (2, 3), (3.1, 3.5), (3.5, 4)), sung("(Ей)", (5, 6)), sung("Три", (7, 8))]
    )

    assert split_backing(once) == once


def test_backing_spans_gives_one_span_per_bracket_group() -> None:
    (split,) = split_backing([sung("Раз (два) три (чотири п'ять)", (1, 2), (2.5, 3), (3, 4), (4.5, 5), (5, 6))])

    assert backing_spans([split]) == [(2.5, 3), (4.5, 6)]
    assert backing_spans([{"text": "x", "words": []}]) == []


def with_backing(start: float, end: float, *backing: tuple[float, float]) -> dict:
    """A line whose words run start..end and whose backing has one group over each of `backing`."""
    return {**line(start, end), "backing": [{"text": "(x)", "start": s, "end": e} for s, e in backing]}


def test_gate_opens_over_a_backing_span_inside_the_lead_and_the_min_gap() -> None:
    lines = [with_backing(2.0, 3.0, (3.05, 3.9)), line(4.2, 5.0)]

    open_, cut = gate_frames(lines, spans_to_voiced([(0, 8)]))

    assert open_[int(3.1 * 20) : int(3.85 * 20)].all()
    assert not open_[int(2.0 * 20) : int(3.0 * 20)].any()
    assert not open_[int(4.2 * 20) : int(5.2 * 20)].any()
    assert not open_[int(3.95 * 20) : int(4.2 * 20)].any()
    assert cut == []


def test_gate_stays_closed_over_a_backing_span_the_voice_is_silent_in() -> None:
    lines = [with_backing(2.0, 3.0, (3.05, 3.9)), line(4.2, 5.0)]

    open_, _ = gate_frames(lines, spans_to_voiced([(0, 3.05), (3.9, 20)]))

    assert not open_[int(3.05 * 20) : int(3.9 * 20)].any()


def test_gate_never_opens_over_a_shown_word() -> None:
    lines = [with_backing(2.0, 3.0, (2.5, 3.5)), line(4.2, 5.0)]  # the backing span runs over the line's last words

    open_, _ = gate_frames(lines, spans_to_voiced([(0, 20)]))

    assert not open_[int(2.0 * 20) : int(3.0 * 20)].any()
    assert open_[int(3.1 * 20) : int(3.45 * 20)].all()


def test_smoothed_gate_is_closed_over_shown_words_next_to_backing(tmp_path) -> None:
    vocals, music = write_stems(tmp_path, [(0, 20)], constant=True, level=0.5)
    # backing 0.04 s after the first line's last word and 0.03 s before the next line's first word
    lines = [with_backing(2.0, 3.0, (3.04, 4.17)), line(4.2, 5.0)]

    mix = mix_backing(str(tmp_path), lines, vocals, music)

    gate = (sf.read(mix.path)[0][:, 0] - sf.read(music)[0][:, 0]) / 0.5
    assert np.abs(gate[int(2.0 * SR) : int(3.0 * SR)]).max() < 1e-3
    assert np.abs(gate[int(4.2 * SR) : int(5.0 * SR)]).max() < 1e-3
    assert gate[int(3.3 * SR) : int(3.9 * SR)].min() > 0.9


def test_backing_is_texted_a_long_span_is_not_cut() -> None:
    lines = [with_backing(2.0, 3.0, (3.05, 15.05)), line(18.0, 19.0)]

    open_, cut = gate_frames(lines, spans_to_voiced([(0, 20)]))

    assert cut == []
    assert open_[int(3.2 * 20) : int(15.0 * 20)].all()


def test_an_untexted_run_is_not_merged_across_a_backing_span() -> None:
    # 5 s of untexted voice, a 1 s backing span, 5 s more: 11 s together, but two runs of 5 s
    lines = [with_backing(15.0, 16.0, (6.0, 7.0)), line(18.0, 19.0)]

    open_, cut = gate_frames(lines, spans_to_voiced([(1, 6), (6, 7), (7, 12)]))

    assert cut == []
    assert open_[int(1.0 * 20) : int(12.0 * 20)].all()


def test_bracket_mix_has_the_voice_only_over_the_backing(tmp_path) -> None:
    # Панічка: the second singer's replies in brackets; the voice before the first line and under the lines stays out
    vocals, music = write_stems(tmp_path, [(0, 20)], constant=True, level=0.5)
    lines = [with_backing(2.0, 3.0, (3.3, 4.5)), line(6.0, 7.0)]

    path = mix_brackets(str(tmp_path), lines, vocals, music)

    assert path is not None and path.endswith("brackets.wav")
    gate = (sf.read(path)[0][:, 0] - sf.read(music)[0][:, 0]) / 0.5
    assert gate[int(3.5 * SR) : int(4.3 * SR)].min() > 0.9
    assert np.abs(gate[: int(3.1 * SR)]).max() < 1e-3
    assert np.abs(gate[int(4.7 * SR) :]).max() < 1e-3


def test_bracket_mix_is_none_for_a_song_without_backing(tmp_path) -> None:
    vocals, music = write_stems(tmp_path, [(0, 20)])

    assert mix_brackets(str(tmp_path), [line(2.0, 3.0)], vocals, music) is None
    assert not (tmp_path / "stems" / "brackets.wav").exists()
