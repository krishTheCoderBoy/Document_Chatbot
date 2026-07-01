"""
BYOK provider key management — add/list/test/remove/toggle a user's own API credentials,
plus a basic usage-statistics summary. Scoped entirely to the current user (no org-level
keys/admin analytics in this pass).
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..core.crypto import decrypt_secret, encrypt_secret, mask_key
from ..core.deps import get_current_user
from ..core.providers import ProviderCredentials, test_connection as _test_connection
from ..db.database import APIUsageLog, User, UserAPIKey, get_db

router = APIRouter(prefix="/providers", tags=["providers"])

_VALID_PROVIDERS = {"openai", "azure_openai", "anthropic", "gemini", "bedrock", "openrouter", "custom"}


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _serialize_key(row: UserAPIKey) -> dict:
    try:
        masked = mask_key(decrypt_secret(row.encrypted_api_key))
    except Exception:
        masked = "****"
    return {
        "id": row.id,
        "provider": row.provider,
        "label": row.label,
        "masked_key": masked,
        "model_name": row.model_name,
        "base_url": row.base_url,
        "organization_id": row.organization_id,
        "deployment_name": row.deployment_name,
        "region": row.region,
        "api_version": row.api_version,
        "is_active": bool(row.is_active),
        "last_tested_at": row.last_tested_at.isoformat() if row.last_tested_at else None,
        "last_test_status": row.last_test_status,
        "last_test_message": row.last_test_message,
        "last_used_at": row.last_used_at.isoformat() if row.last_used_at else None,
        "created_at": row.created_at.isoformat(),
    }


def _get_owned_key_or_404(key_id: int, user_id: int, db: Session) -> UserAPIKey:
    row = db.query(UserAPIKey).filter(UserAPIKey.id == key_id, UserAPIKey.user_id == user_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="API key not found")
    return row


def _credentials_from_row(row: UserAPIKey) -> ProviderCredentials:
    return ProviderCredentials(
        provider=row.provider,
        api_key=decrypt_secret(row.encrypted_api_key),
        secret_key=decrypt_secret(row.encrypted_secret_key) if row.encrypted_secret_key else "",
        base_url=row.base_url or "",
        model=row.model_name,
        organization_id=row.organization_id or "",
        deployment_name=row.deployment_name or "",
        region=row.region or "",
        api_version=row.api_version or "",
    )


# ─── Add / List / Remove / Toggle ─────────────────────────────────────────────

class AddProviderRequest(BaseModel):
    provider: str
    label: str
    api_key: str                      # or Bedrock access key id
    secret_key: Optional[str] = None  # Bedrock secret access key
    base_url: Optional[str] = None
    model_name: str
    organization_id: Optional[str] = None
    deployment_name: Optional[str] = None
    region: Optional[str] = None
    api_version: Optional[str] = None


@router.post("/add")
def add_provider(
    body: AddProviderRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if body.provider not in _VALID_PROVIDERS:
        raise HTTPException(status_code=400, detail=f"Unknown provider '{body.provider}'")
    if body.provider == "bedrock" and not body.secret_key:
        raise HTTPException(status_code=400, detail="Bedrock requires a secret access key")

    row = UserAPIKey(
        user_id=current_user.id,
        provider=body.provider,
        label=body.label,
        encrypted_api_key=encrypt_secret(body.api_key),
        encrypted_secret_key=encrypt_secret(body.secret_key) if body.secret_key else None,
        base_url=body.base_url,
        model_name=body.model_name,
        organization_id=body.organization_id,
        deployment_name=body.deployment_name,
        region=body.region,
        api_version=body.api_version,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_key(row)


@router.get("/list")
def list_providers(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(UserAPIKey)
        .filter(UserAPIKey.user_id == current_user.id)
        .order_by(UserAPIKey.created_at.desc())
        .all()
    )
    return {"keys": [_serialize_key(r) for r in rows]}


@router.delete("/remove/{key_id}")
def remove_provider(
    key_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = _get_owned_key_or_404(key_id, current_user.id, db)
    db.delete(row)
    db.commit()
    return {"message": "Removed", "id": key_id}


@router.patch("/{key_id}/toggle-active")
def toggle_active(
    key_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = _get_owned_key_or_404(key_id, current_user.id, db)
    row.is_active = not row.is_active
    db.commit()
    return {"id": row.id, "is_active": row.is_active}


# ─── Test connection ──────────────────────────────────────────────────────────

class TestConnectionRequest(BaseModel):
    # Either test an already-saved key by id...
    id: Optional[int] = None
    # ...or test raw untested credentials before saving.
    provider: Optional[str] = None
    api_key: Optional[str] = None
    secret_key: Optional[str] = None
    base_url: Optional[str] = None
    model_name: Optional[str] = None
    deployment_name: Optional[str] = None
    region: Optional[str] = None
    api_version: Optional[str] = None
    organization_id: Optional[str] = None


@router.post("/test")
def test_provider_connection(
    body: TestConnectionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if body.id:
        row = _get_owned_key_or_404(body.id, current_user.id, db)
        creds = _credentials_from_row(row)
    else:
        if not body.provider or not body.api_key or not body.model_name:
            raise HTTPException(status_code=400, detail="provider, api_key, and model_name are required")
        if body.provider not in _VALID_PROVIDERS:
            raise HTTPException(status_code=400, detail=f"Unknown provider '{body.provider}'")
        row = None
        creds = ProviderCredentials(
            provider=body.provider,
            api_key=body.api_key,
            secret_key=body.secret_key or "",
            base_url=body.base_url or "",
            model=body.model_name,
            organization_id=body.organization_id or "",
            deployment_name=body.deployment_name or "",
            region=body.region or "",
            api_version=body.api_version or "",
        )

    result = _test_connection(creds)

    if row is not None:
        row.last_tested_at = datetime.now(timezone.utc)
        row.last_test_status = "success" if result["success"] else "failed"
        row.last_test_message = result.get("message")
        db.commit()

    return result


# ─── Usage statistics ─────────────────────────────────────────────────────────

@router.get("/usage/statistics")
def usage_statistics(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(
            APIUsageLog.provider,
            func.count(APIUsageLog.id).label("requests"),
            func.sum(APIUsageLog.prompt_tokens).label("prompt_tokens"),
            func.sum(APIUsageLog.completion_tokens).label("completion_tokens"),
            func.max(APIUsageLog.created_at).label("last_used_at"),
        )
        .filter(APIUsageLog.user_id == current_user.id)
        .group_by(APIUsageLog.provider)
        .all()
    )
    return {
        "usage": [
            {
                "provider": r.provider,
                "requests": r.requests,
                "prompt_tokens": r.prompt_tokens or 0,
                "completion_tokens": r.completion_tokens or 0,
                "last_used_at": r.last_used_at.isoformat() if r.last_used_at else None,
            }
            for r in rows
        ]
    }
