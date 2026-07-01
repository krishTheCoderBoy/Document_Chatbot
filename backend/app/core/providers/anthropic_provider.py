"""Anthropic Claude API — separate SDK, separate message format (system prompt is a top-level kwarg)."""
from __future__ import annotations

import time
from typing import Iterator

from .base import (
    InvalidCredentialsError, ModelNotFoundError, ProviderCredentials,
    ProviderError, ProviderUnreachableError,
)


def _split_system(messages: list[dict]) -> tuple[str, list[dict]]:
    system_parts = [m["content"] for m in messages if m.get("role") == "system"]
    rest = [m for m in messages if m.get("role") != "system"]
    return "\n\n".join(system_parts), rest


def _translate_error(e: Exception) -> ProviderError:
    name = type(e).__name__
    msg = str(e)
    if "Authentication" in name or "PermissionDenied" in name:
        return InvalidCredentialsError(msg)
    if "NotFound" in name:
        return ModelNotFoundError(msg)
    if "Connection" in name or "Timeout" in name or "APIConnection" in name:
        return ProviderUnreachableError(msg)
    return ProviderError(msg)


def call(messages: list[dict], creds: ProviderCredentials) -> tuple[str, dict]:
    import anthropic

    client = anthropic.Anthropic(api_key=creds.api_key)
    system, rest = _split_system(messages)
    try:
        kwargs = {"model": creds.model, "messages": rest, "max_tokens": 1024}
        if system:
            kwargs["system"] = system
        resp = client.messages.create(**kwargs)
        answer = "".join(block.text for block in resp.content if hasattr(block, "text"))
        usage_dict = {
            "prompt_tokens": getattr(resp.usage, "input_tokens", None),
            "completion_tokens": getattr(resp.usage, "output_tokens", None),
        } if resp.usage else {}
        return answer.strip(), usage_dict
    except ProviderError:
        raise
    except Exception as e:
        raise _translate_error(e) from e


def call_stream(messages: list[dict], creds: ProviderCredentials) -> Iterator[dict]:
    import anthropic

    client = anthropic.Anthropic(api_key=creds.api_key)
    system, rest = _split_system(messages)
    kwargs = {"model": creds.model, "messages": rest, "max_tokens": 1024}
    if system:
        kwargs["system"] = system

    try:
        with client.messages.stream(**kwargs) as stream:
            for text in stream.text_stream:
                if text:
                    yield {"type": "token", "text": text}
            final = stream.get_final_message()
    except Exception as e:
        raise _translate_error(e) from e

    usage = getattr(final, "usage", None)
    yield {
        "type": "done",
        "usage": {
            "prompt_tokens": getattr(usage, "input_tokens", None) if usage else None,
            "completion_tokens": getattr(usage, "output_tokens", None) if usage else None,
        },
        "model_used": creds.model,
    }


def test_connection(creds: ProviderCredentials) -> dict:
    import anthropic

    client = anthropic.Anthropic(api_key=creds.api_key)
    start = time.perf_counter()
    try:
        resp = client.messages.create(
            model=creds.model, max_tokens=5,
            messages=[{"role": "user", "content": "Reply with the single word OK."}],
        )
        elapsed_ms = int((time.perf_counter() - start) * 1000)
        answer = "".join(block.text for block in resp.content if hasattr(block, "text"))
        return {"success": True, "model": creds.model, "response_time_ms": elapsed_ms, "message": answer.strip()}
    except Exception as e:
        err = _translate_error(e)
        return {"success": False, "model": creds.model, "response_time_ms": None, "message": str(err)}
