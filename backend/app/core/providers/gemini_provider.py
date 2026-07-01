"""Google Gemini — separate SDK, uses contents=[...] instead of an OpenAI-style messages list."""
from __future__ import annotations

import time
from typing import Iterator

from .base import (
    InvalidCredentialsError, ModelNotFoundError, ProviderCredentials,
    ProviderError, ProviderUnreachableError,
)


def _to_gemini_contents(messages: list[dict]) -> tuple[str | None, list[dict]]:
    """Gemini has no 'system' role in contents; system prompt is passed separately."""
    system_parts = [m["content"] for m in messages if m.get("role") == "system"]
    system = "\n\n".join(system_parts) or None
    contents = []
    for m in messages:
        if m.get("role") == "system":
            continue
        role = "model" if m.get("role") == "assistant" else "user"
        contents.append({"role": role, "parts": [m["content"]]})
    return system, contents


def _translate_error(e: Exception) -> ProviderError:
    name = type(e).__name__
    msg = str(e)
    if "PermissionDenied" in name or "Unauthenticated" in name:
        return InvalidCredentialsError(msg)
    if "NotFound" in name:
        return ModelNotFoundError(msg)
    if "DeadlineExceeded" in name or "ServiceUnavailable" in name or "connection" in msg.lower():
        return ProviderUnreachableError(msg)
    return ProviderError(msg)


def _get_model(creds: ProviderCredentials, system: str | None):
    import google.generativeai as genai

    genai.configure(api_key=creds.api_key)
    kwargs = {}
    if system:
        kwargs["system_instruction"] = system
    return genai.GenerativeModel(creds.model, **kwargs)


def call(messages: list[dict], creds: ProviderCredentials) -> tuple[str, dict]:
    system, contents = _to_gemini_contents(messages)
    try:
        model = _get_model(creds, system)
        resp = model.generate_content(contents, generation_config={"max_output_tokens": 1024, "temperature": 0.1})
        usage = getattr(resp, "usage_metadata", None)
        usage_dict = {
            "prompt_tokens": getattr(usage, "prompt_token_count", None),
            "completion_tokens": getattr(usage, "candidates_token_count", None),
        } if usage else {}
        return resp.text.strip(), usage_dict
    except ProviderError:
        raise
    except Exception as e:
        raise _translate_error(e) from e


def call_stream(messages: list[dict], creds: ProviderCredentials) -> Iterator[dict]:
    system, contents = _to_gemini_contents(messages)
    try:
        model = _get_model(creds, system)
        stream = model.generate_content(
            contents, stream=True, generation_config={"max_output_tokens": 1024, "temperature": 0.1},
        )
        last_usage = None
        for chunk in stream:
            if chunk.text:
                yield {"type": "token", "text": chunk.text}
            last_usage = getattr(chunk, "usage_metadata", None) or last_usage
    except Exception as e:
        raise _translate_error(e) from e

    yield {
        "type": "done",
        "usage": {
            "prompt_tokens": getattr(last_usage, "prompt_token_count", None) if last_usage else None,
            "completion_tokens": getattr(last_usage, "candidates_token_count", None) if last_usage else None,
        },
        "model_used": creds.model,
    }


def test_connection(creds: ProviderCredentials) -> dict:
    start = time.perf_counter()
    try:
        model = _get_model(creds, None)
        resp = model.generate_content(
            "Reply with the single word OK.", generation_config={"max_output_tokens": 5},
        )
        elapsed_ms = int((time.perf_counter() - start) * 1000)
        return {"success": True, "model": creds.model, "response_time_ms": elapsed_ms, "message": resp.text.strip()}
    except Exception as e:
        err = _translate_error(e)
        return {"success": False, "model": creds.model, "response_time_ms": None, "message": str(err)}
