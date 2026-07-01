"""OpenAI, OpenRouter, Azure OpenAI, and custom/self-hosted OpenAI-compatible endpoints."""
from __future__ import annotations

import time
from typing import Iterator

from .base import (
    InvalidCredentialsError, ModelNotFoundError, ProviderCredentials,
    ProviderError, ProviderUnreachableError,
)


def _build_client(creds: ProviderCredentials):
    from openai import AzureOpenAI, OpenAI

    if creds.provider == "azure_openai":
        return AzureOpenAI(
            azure_endpoint=creds.base_url,
            api_key=creds.api_key,
            api_version=creds.api_version or "2024-06-01",
        )

    kwargs = {"api_key": creds.api_key}
    if creds.base_url:
        kwargs["base_url"] = creds.base_url
    if creds.organization_id:
        kwargs["organization"] = creds.organization_id
    return OpenAI(**kwargs)


def _model_for(creds: ProviderCredentials) -> str:
    return creds.deployment_name if creds.provider == "azure_openai" and creds.deployment_name else creds.model


def _translate_error(e: Exception) -> ProviderError:
    msg = str(e)
    status = getattr(e, "status_code", None)
    if status in (401, 403) or "authentication" in msg.lower() or "invalid api key" in msg.lower():
        return InvalidCredentialsError(msg)
    if status == 404 or "not found" in msg.lower() or "does not exist" in msg.lower():
        return ModelNotFoundError(msg)
    if "connection" in msg.lower() or "timeout" in msg.lower():
        return ProviderUnreachableError(msg)
    return ProviderError(msg)


def call(messages: list[dict], creds: ProviderCredentials) -> tuple[str, dict]:
    client = _build_client(creds)
    try:
        resp = client.chat.completions.create(
            model=_model_for(creds), messages=messages, temperature=0.1, max_tokens=1024,
        )
        usage = resp.usage
        usage_dict = {
            "prompt_tokens": getattr(usage, "prompt_tokens", None),
            "completion_tokens": getattr(usage, "completion_tokens", None),
        } if usage else {}
        return resp.choices[0].message.content.strip(), usage_dict
    except ProviderError:
        raise
    except Exception as e:
        raise _translate_error(e) from e


def call_stream(messages: list[dict], creds: ProviderCredentials) -> Iterator[dict]:
    client = _build_client(creds)
    try:
        stream = client.chat.completions.create(
            model=_model_for(creds), messages=messages, temperature=0.1, max_tokens=1024, stream=True,
        )
    except Exception as e:
        raise _translate_error(e) from e

    full = []
    try:
        for chunk in stream:
            token = chunk.choices[0].delta.content or ""
            if token:
                full.append(token)
                yield {"type": "token", "text": token}
    except Exception as e:
        raise _translate_error(e) from e

    yield {
        "type": "done",
        "usage": {"prompt_tokens": None, "completion_tokens": None},
        "model_used": _model_for(creds),
    }


def test_connection(creds: ProviderCredentials) -> dict:
    client = _build_client(creds)
    start = time.perf_counter()
    try:
        resp = client.chat.completions.create(
            model=_model_for(creds),
            messages=[{"role": "user", "content": "Reply with the single word OK."}],
            max_tokens=5,
        )
        elapsed_ms = int((time.perf_counter() - start) * 1000)
        return {
            "success": True,
            "model": _model_for(creds),
            "response_time_ms": elapsed_ms,
            "message": resp.choices[0].message.content.strip(),
        }
    except Exception as e:
        err = _translate_error(e)
        return {"success": False, "model": _model_for(creds), "response_time_ms": None, "message": str(err)}
