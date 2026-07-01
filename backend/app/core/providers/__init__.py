"""
Provider manager — uniform entry point for calling any BYOK provider family.

This is a parallel path to rag_engine._call_with_fallback(), used only when a caller
supplies user credentials (ProviderCredentials). The app-default local/OpenRouter path
in rag_engine.py is untouched and remains the path for the common "no custom key" case.
"""
from __future__ import annotations

from typing import Iterator

from . import anthropic_provider, bedrock_provider, gemini_provider, openai_compatible
from .base import (
    InvalidCredentialsError, ModelNotFoundError, ProviderCredentials,
    ProviderError, ProviderUnreachableError,
)

_OPENAI_COMPATIBLE = {"openai", "azure_openai", "openrouter", "custom"}

_ADAPTERS = {
    "anthropic": anthropic_provider,
    "gemini": gemini_provider,
    "bedrock": bedrock_provider,
}


def _adapter(provider: str):
    if provider in _OPENAI_COMPATIBLE:
        return openai_compatible
    if provider in _ADAPTERS:
        return _ADAPTERS[provider]
    raise ProviderError(f"Unknown provider family: {provider}")


def call_llm(messages: list[dict], creds: ProviderCredentials) -> tuple[str, dict]:
    """Returns (answer_text, usage_dict). Raises ProviderError on failure."""
    return _adapter(creds.provider).call(messages, creds)


def call_llm_stream(messages: list[dict], creds: ProviderCredentials) -> Iterator[dict]:
    """
    Yields dict events: {"type": "token", "text": "..."} then a final
    {"type": "done", "usage": {...}, "model_used": "..."}.
    Raises ProviderError immediately if auth/connection fails before the first token.
    """
    yield from _adapter(creds.provider).call_stream(messages, creds)


def test_connection(creds: ProviderCredentials) -> dict:
    """Minimal live call. Returns {"success", "model", "response_time_ms", "message"}."""
    return _adapter(creds.provider).test_connection(creds)


__all__ = [
    "call_llm", "call_llm_stream", "test_connection",
    "ProviderCredentials", "ProviderError",
    "InvalidCredentialsError", "ProviderUnreachableError", "ModelNotFoundError",
]
