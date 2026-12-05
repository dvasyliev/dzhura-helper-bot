import base64
import json

import pytest
import responses

from dzhura_helper_bot.shared import gemini
from dzhura_helper_bot.shared.gemini import GeminiError, ask_about_audio

URL = f"{gemini.API}/models/{gemini.MODEL}:generateContent"
SCHEMA = {"type": "object", "properties": {"choice": {"type": "string"}}, "required": ["choice"]}


def answer(*parts: dict) -> dict:
    return {"candidates": [{"content": {"role": "model", "parts": list(parts)}, "finishReason": "STOP"}]}


@responses.activate
def test_sends_the_clip_and_the_question_and_reads_the_json_answer() -> None:
    responses.post(URL, json=answer({"text": "thinking", "thought": True}, {"text": '{"choice": "B"}'}))

    assert ask_about_audio("k", b"RIFF", "audio/wav", "Which one?", SCHEMA) == {"choice": "B"}

    sent = responses.calls[0].request
    assert isinstance(sent.body, bytes)
    body = json.loads(sent.body)
    assert sent.headers["x-goog-api-key"] == "k"
    clip, question = body["contents"][0]["parts"]
    assert clip["inlineData"] == {"mimeType": "audio/wav", "data": base64.b64encode(b"RIFF").decode()}
    assert question == {"text": "Which one?"}
    assert body["generationConfig"]["responseMimeType"] == "application/json"
    assert body["generationConfig"]["responseJsonSchema"] == SCHEMA


@responses.activate
def test_retries_a_busy_service() -> None:
    responses.post(URL, status=503)
    responses.post(URL, json=answer({"text": '{"choice": "A"}'}))

    assert ask_about_audio("k", b"RIFF", "audio/wav", "Which one?", SCHEMA) == {"choice": "A"}
    assert len(responses.calls) == 2


@responses.activate
def test_raises_when_the_prompt_is_blocked() -> None:
    responses.post(URL, json={"promptFeedback": {"blockReason": "OTHER"}})

    with pytest.raises(GeminiError, match="OTHER"):
        ask_about_audio("k", b"RIFF", "audio/wav", "Which one?", SCHEMA)
