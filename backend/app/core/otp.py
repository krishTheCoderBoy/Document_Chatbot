"""
In-memory OTP store + SMTP delivery.

OTPs are 6-digit codes, valid for 10 minutes, max 3 attempts per code.
Store is keyed by email; each entry is replaced when a new OTP is requested.
"""
import logging
import random
import smtplib
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Optional

from .config import settings

log = logging.getLogger(__name__)

OTP_TTL_MINUTES = 10
OTP_MAX_ATTEMPTS = 3

# { email: {code, expires_at, attempts} }
_store: dict[str, dict] = {}


def _generate() -> str:
    return f"{random.SystemRandom().randint(0, 999999):06d}"


def issue_otp(email: str) -> str:
    """Generate a new OTP for the email, store it, send via SMTP. Returns the code (for testing only)."""
    code = _generate()
    _store[email.lower()] = {
        "code": code,
        "expires_at": datetime.now(timezone.utc) + timedelta(minutes=OTP_TTL_MINUTES),
        "attempts": 0,
    }
    _send_email(email, code)
    log.info(f"OTP issued for {email}")
    return code


def verify_otp(email: str, code: str) -> tuple[bool, str]:
    """
    Returns (success, error_message).
    Consuming a valid OTP removes it from the store.
    """
    entry = _store.get(email.lower())
    if not entry:
        return False, "No OTP was requested for this email"

    if datetime.now(timezone.utc) > entry["expires_at"]:
        _store.pop(email.lower(), None)
        return False, "OTP has expired - please request a new one"

    entry["attempts"] += 1
    if entry["attempts"] > OTP_MAX_ATTEMPTS:
        _store.pop(email.lower(), None)
        return False, "Too many incorrect attempts - please request a new OTP"

    if entry["code"] != code.strip():
        remaining = OTP_MAX_ATTEMPTS - entry["attempts"]
        return False, f"Incorrect OTP - {remaining} attempt(s) remaining"

    # Valid - consume it
    _store.pop(email.lower(), None)
    return True, ""


def _smtp_config_error() -> Optional[str]:
    if not settings.SMTP_USER:
        return "SMTP_USER is missing"
    if "@" not in settings.SMTP_USER:
        return "SMTP_USER must be a valid email address"
    if not settings.SMTP_PASSWORD:
        return "SMTP_PASSWORD is missing"
    if not settings.SMTP_FROM:
        return "SMTP_FROM is missing"
    return None


def _is_smtp_configured() -> bool:
    return _smtp_config_error() is None


def _send_email(to: str, code: str):
    config_error = _smtp_config_error()
    if config_error:
        log.warning(f"SMTP not configured ({config_error}) - OTP for {to} is: {code}")
        return

    msg = MIMEMultipart("alternative")
    msg["Subject"] = "Your Doc AI Workspace verification code"
    msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
    msg["To"] = to

    plain = f"Your verification code is: {code}\n\nIt expires in {OTP_TTL_MINUTES} minutes."
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px;">
      <div style="text-align:center;margin-bottom:24px;">
        <div style="display:inline-block;background:#6366f1;border-radius:16px;padding:16px 24px;">
          <span style="color:white;font-size:20px;font-weight:bold;">Doc AI Workspace</span>
        </div>
      </div>
      <h2 style="color:#1f2937;text-align:center;margin-bottom:8px;">Verification Code</h2>
      <p style="color:#6b7280;text-align:center;margin-bottom:32px;">
        Use the code below to verify your identity.
      </p>
      <div style="background:#f3f4f6;border-radius:16px;padding:32px;text-align:center;margin-bottom:24px;">
        <span style="font-size:40px;font-weight:bold;letter-spacing:12px;color:#6366f1;">{code}</span>
      </div>
      <p style="color:#9ca3af;font-size:13px;text-align:center;">
        This code expires in <strong>{OTP_TTL_MINUTES} minutes</strong>.<br>
        If you did not request this, you can safely ignore this email.
      </p>
    </div>
    """

    msg.attach(MIMEText(plain, "plain"))
    msg.attach(MIMEText(html, "html"))

    try:
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as smtp:
            smtp.ehlo()
            smtp.starttls()
            smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            smtp.sendmail(settings.SMTP_USER, to, msg.as_string())
        log.info(f"OTP email sent to {to}")
    except Exception as e:
        log.error(
            f"Failed to send OTP email to {to} using {settings.SMTP_HOST}:{settings.SMTP_PORT} "
            f"as {settings.SMTP_USER}: {e}"
        )
        raise


def _send_admin_request_email(to: str, requester_username: str, requester_email: str):
    """Send an admin-access request notification email to an admin."""
    msg = MIMEMultipart("alternative")
    msg["Subject"] = f"Admin access request from {requester_username}"
    msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
    msg["To"] = to

    plain = (
        f"User {requester_username} ({requester_email}) has requested admin access.\n\n"
        "Log in to the Admin Panel -> Users tab to promote them."
    )
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px;">
      <div style="text-align:center;margin-bottom:24px;">
        <div style="display:inline-block;background:#6366f1;border-radius:16px;padding:16px 24px;">
          <span style="color:white;font-size:20px;font-weight:bold;">Doc AI Workspace</span>
        </div>
      </div>
      <h2 style="color:#1f2937;text-align:center;margin-bottom:8px;">Admin Access Request</h2>
      <p style="color:#6b7280;text-align:center;margin-bottom:24px;">
        A user has requested admin privileges.
      </p>
      <div style="background:#f3f4f6;border-radius:16px;padding:24px;margin-bottom:24px;">
        <p style="margin:0 0 8px 0;font-size:14px;color:#374151;">
          <strong>Username:</strong> {requester_username}
        </p>
        <p style="margin:0;font-size:14px;color:#374151;">
          <strong>Email:</strong> {requester_email}
        </p>
      </div>
      <p style="color:#6b7280;font-size:14px;text-align:center;">
        Log in to the <strong>Admin Panel -> Users</strong> tab to promote this user.
      </p>
    </div>
    """

    msg.attach(MIMEText(plain, "plain"))
    msg.attach(MIMEText(html, "html"))

    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as smtp:
        smtp.ehlo()
        smtp.starttls()
        smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        smtp.sendmail(settings.SMTP_USER, to, msg.as_string())
    log.info(f"Admin request email sent to {to} for {requester_email}")
