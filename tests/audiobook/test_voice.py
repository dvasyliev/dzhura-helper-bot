import io
import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from pydantic import ValidationError

from dzhura_helper_bot.audiobook import voice
from dzhura_helper_bot.audiobook.voice import Job

JOB = {
    "provider": "holos",
    "language": "uk",
    "voice": "Speaker_0",
    "text_dir": "t",
    "audio_dir": "a",
    "dictionary": "d.txt",
    "chapters": [{"index": 0, "name": "001", "text": "Привіт."}],
}


def test_job_defaults_optional_fields():
    job = Job.model_validate(JOB)
    assert (job.report, job.tempo, job.one_file) == (None, 1.0, False)


def test_job_without_a_voice_is_rejected():
    with pytest.raises(ValidationError, match="voice"):
        Job.model_validate({k: v for k, v in JOB.items() if k != "voice"})


def run_main(
    monkeypatch,
    capsys,
    provider,
    chapters: int = 2,
    tempo: float = 1.0,
    extra: dict | None = None,
    silences=lambda _data: [],
) -> list[dict]:
    job = {
        **JOB,
        "tempo": tempo,
        "chapters": [{"index": i, "name": f"00{i}", "text": "Привіт."} for i in range(chapters)],
        **(extra or {}),
    }
    monkeypatch.setattr(voice.sys, "stdin", io.StringIO(json.dumps(job)))
    monkeypatch.setitem(voice.PROVIDERS, "holos", lambda _cache: provider)
    monkeypatch.setitem(voice.PREPARE, "uk", lambda *_: "text.txt")
    monkeypatch.setattr(voice, "ProcessPoolExecutor", ThreadPoolExecutor)
    monkeypatch.setattr(voice.Path, "read_text", lambda *_, **__: "Привіт.")
    monkeypatch.setattr(voice, "apply_dictionary", lambda text, _: text)
    monkeypatch.setattr(voice, "load_stress", lambda _: {})
    monkeypatch.setattr(voice, "master", lambda data, _: data)
    monkeypatch.setattr(voice, "long_silences", silences)
    monkeypatch.setattr(voice, "save", lambda parts, _dir, name: [f"{name}.mp3"])
    voice.main()
    return [json.loads(line) for line in capsys.readouterr().out.splitlines()]


def test_a_chapter_failing_twice_reports_its_real_error_and_stops(monkeypatch, tmp_path, capsys):
    calls: list[str] = []

    def provider(text: str, _voice: str) -> tuple[list[bytes], list[float]]:
        calls.append(text)
        raise RuntimeError("model crashed")

    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    lines = run_main(monkeypatch, capsys, provider)
    assert lines == [{"chapter": 0, "error": "model crashed"}]
    assert len(calls) == 2


def test_a_chapter_failing_once_is_retried_and_voiced(monkeypatch, tmp_path, capsys):
    calls: list[str] = []

    def provider(text: str, _voice: str) -> tuple[list[bytes], list[float]]:
        calls.append(text)
        if len(calls) == 1:
            raise RuntimeError("hiccup")
        return [b"mp3"], [0.0]

    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    lines = run_main(monkeypatch, capsys, provider, chapters=1)
    assert lines == [{"chapter": 0, "files": ["000.mp3"], "starts": [0.0]}]
    assert len(calls) == 2


def test_line_starts_are_in_seconds_of_the_sped_up_audio(monkeypatch, tmp_path, capsys):
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    lines = run_main(monkeypatch, capsys, lambda *_: ([b"mp3"], [0.0, 3.0, 7.5]), chapters=1, tempo=1.5)
    assert lines[0]["starts"] == [0.0, 2.0, 5.0]


def test_a_book_job_tags_each_file_with_title_and_track(monkeypatch, tmp_path, capsys):
    tagged: list[dict] = []

    def fake_tag(data, **fields):
        tagged.append(fields)
        return data

    monkeypatch.setattr(voice, "tag", fake_tag)
    cover = tmp_path / "cover.jpg"
    cover.write_bytes(b"jpeg")
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    extra = {
        "book": "Книга",
        "author": "Автор",
        "cover": str(cover),
        "chapters": [{"index": 4, "name": "005 X", "title": "Розділ", "text": "Привіт."}],
    }
    run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a", b"b"], [0.0]), extra=extra)
    assert tagged == [
        {"title": "005. Розділ", "track": 5, "album": "Книга", "artist": "Автор", "cover": b"jpeg"},
        {"title": "005. Розділ (2)", "track": 5, "album": "Книга", "artist": "Автор", "cover": b"jpeg"},
    ]


def test_a_job_without_a_book_is_not_tagged(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(voice, "tag", lambda *_, **__: pytest.fail("tagged"))
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), chapters=1)


def test_an_unreadable_cover_leaves_the_files_tagged_without_a_picture(monkeypatch, tmp_path, capsys):
    tagged: list[dict] = []
    monkeypatch.setattr(voice, "tag", lambda data, **fields: tagged.append(fields) or data)
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    extra = {"book": "Книга", "cover": str(tmp_path)}  # a directory: exists, cannot be read
    lines = run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), chapters=1, extra=extra)
    assert lines == [{"chapter": 0, "files": ["000.mp3"], "starts": [0.0]}]
    assert [t["cover"] for t in tagged] == [None]


def test_the_cover_is_read_once_per_job(monkeypatch, tmp_path, capsys):
    reads: list[str] = []
    cover = tmp_path / "cover.jpg"
    cover.write_bytes(b"jpeg")
    real = voice.Path.read_bytes
    monkeypatch.setattr(voice.Path, "read_bytes", lambda self: reads.append(str(self)) or real(self))
    monkeypatch.setattr(voice, "tag", lambda data, **_: data)
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), extra={"book": "B", "cover": str(cover)})
    assert reads == [str(cover)]


def test_no_silence_adds_no_field(monkeypatch, tmp_path, capsys):
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    lines = run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a", b"b"], [0.0]), chapters=1)
    assert "silences" not in lines[0]


def test_long_silences_are_reported_with_their_file_index(monkeypatch, tmp_path, capsys):
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    found = {b"b": [(754.0, 4.24)]}
    lines = run_main(
        monkeypatch,
        capsys,
        lambda _text, _voice: ([b"a", b"b"], [0.0]),
        chapters=1,
        silences=lambda d: found.get(d, []),
    )
    assert lines[0]["silences"] == [[1, 754.0, 4.2]]


def test_a_failing_silence_check_does_not_stop_the_voicing(monkeypatch, tmp_path, capsys):
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))

    def broken(_data):
        raise FileNotFoundError("ffmpeg")

    lines = run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), chapters=1, silences=broken)
    assert lines[0]["files"] == ["000.mp3"]
    assert "silences" not in lines[0] and "error" not in lines[0]


def checked(monkeypatch, tmp_path, found):
    monkeypatch.setitem(JOB, "text_dir", str(tmp_path / "t"))
    monkeypatch.setitem(JOB, "audio_dir", str(tmp_path / "a"))
    asked: list[tuple] = []
    monkeypatch.setattr(voice, "duration", lambda _path: 12.5)
    monkeypatch.setattr(voice, "check", lambda *a: asked.append(a) or found)
    return asked


def test_without_check_nothing_is_listened_to(monkeypatch, tmp_path, capsys):
    asked = checked(monkeypatch, tmp_path, [{"chapter": 0, "line": 1, "expected": "a", "heard": "b", "score": 0.1}])
    lines = run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), chapters=1)
    assert asked == []
    assert all("mismatch" not in line for line in lines)


def test_with_check_a_mismatch_is_printed_after_the_last_chapter(monkeypatch, tmp_path, capsys):
    found = {"chapter": 1, "line": 3, "expected": "a", "heard": "b", "score": 0.1}
    asked = checked(monkeypatch, tmp_path, [found])
    lines = run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), extra={"check": True})
    assert [("mismatch" in line) for line in lines] == [False, False, True]
    assert lines[-1] == {"mismatch": 1, "line": 3, "expected": "a", "heard": "b", "score": 0.1}
    [(voiced, count, language)] = asked
    assert [(v.index, v.starts, v.total, v.lines) for v in voiced] == [(i, [0.0], 12.5, ["Привіт."]) for i in (0, 1)]
    assert (count, language) == (5, "uk")


def test_with_check_nothing_is_listened_to_after_an_error(monkeypatch, tmp_path, capsys):
    asked = checked(monkeypatch, tmp_path, [])

    def provider(_text: str, _voice: str) -> tuple[list[bytes], list[float]]:
        raise RuntimeError("boom")

    lines = run_main(monkeypatch, capsys, provider, chapters=1, extra={"check": True})
    assert lines == [{"chapter": 0, "error": "boom"}]
    assert asked == []


def test_a_failing_check_leaves_the_voicing_output_unchanged(monkeypatch, tmp_path, capsys):
    checked(monkeypatch, tmp_path, [])

    def boom(*_a):
        raise RuntimeError("no model")

    monkeypatch.setattr(voice, "check", boom)
    lines = run_main(monkeypatch, capsys, lambda _text, _voice: ([b"a"], [0.0]), extra={"check": True})
    assert [line["chapter"] for line in lines] == [0, 1]
