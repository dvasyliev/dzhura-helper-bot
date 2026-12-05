"""Gemini API client: asks a model a question about a sound clip and reads its answer as JSON."""

import base64
import json

import requests

from dzhura_helper_bot.shared.retry import retry_transient

API = "https://generativelanguage.googleapis.com/v1beta"
MODEL = "gemini-3.8-flash"
TIMEOUT = (10, 120)  # seconds to connect, seconds to wait for the answer


class GeminiError(RuntimeError):
    """The model gave no answer (the prompt was blocked, or the answer was cut off)."""


@retry_transient
def _generate(key: str, model: str, body: dict) -> dict:
    r = requests.post(
        f"{API}/models/{model}:generateContent", json=body, headers={"x-goog-api-key": key}, timeout=TIMEOUT
    )
    r.raise_for_status()
    return r.json()


def ask_about_audio(key: str, audio: bytes, mime: str, question: str, schema: dict, *, model: str = MODEL) -> dict:
    """The model's answer to `question` about the clip, shaped by the JSON `schema`."""
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inlineData": {"mimeType": mime, "data": base64.b64encode(audio).decode()}},
                    {"text": question},
                ],
            }
        ],
        "generationConfig": {"responseMimeType": "application/json", "responseJsonSchema": schema},
    }
    reply = _generate(key, model, body)
    candidates = reply.get("candidates") or []
    parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
    text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
    if not text:
        reason = reply.get("promptFeedback", {}).get("blockReason") or (
            candidates and candidates[0].get("finishReason")
        )
        raise GeminiError(f"Gemini gave no answer: {reason}")
    return json.loads(text)
