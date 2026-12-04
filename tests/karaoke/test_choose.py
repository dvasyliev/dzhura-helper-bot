import subprocess

import pytest

from dzhura_helper_bot.karaoke import choose
from dzhura_helper_bot.karaoke.choose import FAILED, ask_claude, parse_pick


@pytest.mark.parametrize(
    ("reply", "expected"),
    [('{"pick": 2}', 1), ('Sure: {"pick": 1}', 0), ('{"pick": null}', None), ('{"pick": 5}', None), ("no idea", None)],
)
def test_parse_pick(reply: str, expected: int | None) -> None:
    assert parse_pick(reply, 2) == expected


def test_ask_claude_reads_the_pick_from_the_json_output(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict = {}

    def run(args, **kwargs):  # noqa: ANN001
        seen["args"], seen["input"], seen["env"] = args, kwargs["input"], kwargs["env"]
        return subprocess.CompletedProcess(
            args, 0, stdout='{"is_error": false, "result": "{\\"pick\\": 2}"}', stderr=""
        )

    monkeypatch.setattr(choose.subprocess, "run", run)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "secret")
    assert ask_claude("раз два", ["перший", "другий"]) == 1
    assert seen["args"][:2] == ["claude", "-p"] and "ANTHROPIC_API_KEY" not in seen["env"]
    assert "Text 2:\nдругий" in seen["input"] and "раз два" in seen["input"]


@pytest.mark.parametrize("failure", [FileNotFoundError(), subprocess.TimeoutExpired("claude", 180)])
def test_ask_claude_failure_is_none(monkeypatch: pytest.MonkeyPatch, failure: Exception) -> None:
    def run(*_a, **_k):  # noqa: ANN002, ANN003
        raise failure

    monkeypatch.setattr(choose.subprocess, "run", run)
    assert ask_claude("раз", ["а", "б"]) == FAILED


@pytest.mark.parametrize(
    "result",
    [
        subprocess.CompletedProcess([], 1, stdout="", stderr="boom"),
        subprocess.CompletedProcess([], 0, stdout='{"is_error": true, "result": "x"}', stderr=""),
        subprocess.CompletedProcess([], 0, stdout="not json", stderr=""),
        subprocess.CompletedProcess([], 0, stdout='{"is_error": false, "result": "no idea"}', stderr=""),
        subprocess.CompletedProcess([], 0, stdout='{"is_error": false, "result": "{\\"pick\\": 9}"}', stderr=""),
    ],
)
def test_ask_claude_bad_answer_is_none(monkeypatch: pytest.MonkeyPatch, result: subprocess.CompletedProcess) -> None:
    monkeypatch.setattr(choose.subprocess, "run", lambda *_a, **_k: result)
    assert ask_claude("раз", ["а", "б"]) == FAILED


def test_ask_claude_a_real_null_is_none_not_a_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    out = subprocess.CompletedProcess([], 0, stdout='{"is_error": false, "result": "{\\"pick\\": null}"}', stderr="")
    monkeypatch.setattr(choose.subprocess, "run", lambda *_a, **_k: out)
    assert ask_claude("раз", ["а", "б"]) is None
