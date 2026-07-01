"""Fernet-based encryption for user-supplied BYOK API credentials at rest."""
from __future__ import annotations

from cryptography.fernet import Fernet

from .config import settings

_fernet: Fernet | None = None


def _get_fernet() -> Fernet:
    global _fernet
    if _fernet is None:
        _fernet = Fernet(settings.ENCRYPTION_KEY.encode())
    return _fernet


def encrypt_secret(plaintext: str) -> str:
    """Encrypt a plaintext secret. Returns an opaque urlsafe token string for TEXT storage."""
    return _get_fernet().encrypt(plaintext.encode()).decode()


def decrypt_secret(token: str) -> str:
    """Decrypt a token produced by encrypt_secret. Raises cryptography.fernet.InvalidToken on tamper/wrong key."""
    return _get_fernet().decrypt(token.encode()).decode()


def mask_key(plaintext: str) -> str:
    """Mask a secret for display, e.g. 'sk-abcdef123456' -> 'sk-ab********3456'."""
    if not plaintext:
        return ""
    if len(plaintext) <= 8:
        return "*" * len(plaintext)
    return f"{plaintext[:5]}{'*' * 8}{plaintext[-4:]}"
