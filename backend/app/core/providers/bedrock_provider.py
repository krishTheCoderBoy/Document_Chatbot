"""
AWS Bedrock — only the Anthropic-Claude-on-Bedrock request/response body shape is supported.
Titan/Llama/other Bedrock model families use different body shapes and are out of scope for this pass.
"""
from __future__ import annotations

import json
import time
from typing import Iterator

from .base import (
    InvalidCredentialsError, ModelNotFoundError, ProviderCredentials,
    ProviderError, ProviderUnreachableError,
)

_ANTHROPIC_VERSION = "bedrock-2023-05-31"


def _split_system(messages: list[dict]) -> tuple[str, list[dict]]:
    system_parts = [m["content"] for m in messages if m.get("role") == "system"]
    rest = [m for m in messages if m.get("role") != "system"]
    return "\n\n".join(system_parts), rest


def _client(creds: ProviderCredentials):
    import boto3

    return boto3.client(
        "bedrock-runtime",
        region_name=creds.region or "us-east-1",
        aws_access_key_id=creds.api_key,
        aws_secret_access_key=creds.secret_key,
    )


def _translate_error(e: Exception) -> ProviderError:
    name = type(e).__name__
    msg = str(e)
    if "UnrecognizedClientException" in name or "AccessDeniedException" in name or "AuthFailure" in name:
        return InvalidCredentialsError(msg)
    if "ResourceNotFoundException" in name or "ValidationException" in name:
        return ModelNotFoundError(msg)
    if "EndpointConnectionError" in name or "ConnectTimeoutError" in name:
        return ProviderUnreachableError(msg)
    return ProviderError(msg)


def _body(messages: list[dict], max_tokens: int) -> str:
    system, rest = _split_system(messages)
    payload = {
        "anthropic_version": _ANTHROPIC_VERSION,
        "max_tokens": max_tokens,
        "messages": rest,
    }
    if system:
        payload["system"] = system
    return json.dumps(payload)


def call(messages: list[dict], creds: ProviderCredentials) -> tuple[str, dict]:
    client = _client(creds)
    try:
        resp = client.invoke_model(modelId=creds.model, body=_body(messages, 1024))
        data = json.loads(resp["body"].read())
        answer = "".join(block.get("text", "") for block in data.get("content", []))
        usage = data.get("usage", {})
        usage_dict = {
            "prompt_tokens": usage.get("input_tokens"),
            "completion_tokens": usage.get("output_tokens"),
        }
        return answer.strip(), usage_dict
    except ProviderError:
        raise
    except Exception as e:
        raise _translate_error(e) from e


def call_stream(messages: list[dict], creds: ProviderCredentials) -> Iterator[dict]:
    client = _client(creds)
    try:
        resp = client.invoke_model_with_response_stream(modelId=creds.model, body=_body(messages, 1024))
    except Exception as e:
        raise _translate_error(e) from e

    usage_dict: dict = {}
    try:
        for event in resp["body"]:
            chunk = json.loads(event["chunk"]["bytes"])
            etype = chunk.get("type")
            if etype == "content_block_delta":
                text = chunk.get("delta", {}).get("text", "")
                if text:
                    yield {"type": "token", "text": text}
            elif etype == "message_delta":
                usage = chunk.get("usage", {})
                if usage:
                    usage_dict["completion_tokens"] = usage.get("output_tokens")
            elif etype == "message_start":
                usage = chunk.get("message", {}).get("usage", {})
                if usage:
                    usage_dict["prompt_tokens"] = usage.get("input_tokens")
    except Exception as e:
        raise _translate_error(e) from e

    yield {"type": "done", "usage": usage_dict, "model_used": creds.model}


def test_connection(creds: ProviderCredentials) -> dict:
    client = _client(creds)
    start = time.perf_counter()
    try:
        resp = client.invoke_model(
            modelId=creds.model,
            body=_body([{"role": "user", "content": "Reply with the single word OK."}], 5),
        )
        elapsed_ms = int((time.perf_counter() - start) * 1000)
        data = json.loads(resp["body"].read())
        answer = "".join(block.get("text", "") for block in data.get("content", []))
        return {"success": True, "model": creds.model, "response_time_ms": elapsed_ms, "message": answer.strip()}
    except Exception as e:
        err = _translate_error(e)
        return {"success": False, "model": creds.model, "response_time_ms": None, "message": str(err)}
