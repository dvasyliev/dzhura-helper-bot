import json

import pytest

from dzhura_helper_bot.karaoke import fetch as fetch_module
from dzhura_helper_bot.karaoke.fetch import Meta, fetch


class FakeYoutubeDL:
    def __init__(self, _options: dict) -> None:
        pass

    def __enter__(self) -> "FakeYoutubeDL":
        return self

    def __exit__(self, *_: object) -> None:
        pass

    def extract_info(self, _url: str, download: bool) -> dict:
        assert download
        return {"id": "abc", "title": "A & B - Song", "description": "Vocalist: A\nVocalist: B", "duration": 100}


def test_fetch_keeps_the_description(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(fetch_module.yt_dlp, "YoutubeDL", FakeYoutubeDL)
    work, meta = fetch("https://youtu.be/abc", str(tmp_path), "abc")
    assert meta["description"] == "Vocalist: A\nVocalist: B"
    assert json.loads((tmp_path / "A & B - Song" / "meta.json").read_text())["description"] == meta["description"]
    assert work.endswith("A & B - Song")


def test_old_meta_has_an_empty_description() -> None:
    assert Meta.model_validate_json('{"id": "abc"}').description == ""
