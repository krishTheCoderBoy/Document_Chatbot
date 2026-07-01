"""Shared types for the BYOK provider manager."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


class ProviderError(Exception):
    """Base class for all provider-manager errors."""


class InvalidCredentialsError(ProviderError):
    """The API key / credentials were rejected by the provider (401/403-style)."""


class ProviderUnreachableError(ProviderError):
    """Network/connection/timeout failure reaching the provider."""


class ModelNotFoundError(ProviderError):
    """The requested model / deployment does not exist for these credentials."""


@dataclass
class ProviderCredentials:
    provider: str                        # openai|azure_openai|anthropic|gemini|bedrock|openrouter|custom
    api_key: str = ""                    # or Bedrock access key id
    secret_key: str = ""                 # Bedrock secret access key
    base_url: str = ""                   # custom/self-hosted, Azure endpoint
    model: str = ""
    organization_id: str = ""
    deployment_name: str = ""            # Azure
    region: str = ""                     # Azure/Bedrock
    api_version: str = ""                # Azure
