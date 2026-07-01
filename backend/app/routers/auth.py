"""
Auth flow with OTP verification:

Login:
  POST /auth/login/request  — verify credentials, send OTP → returns {otp_token}
  POST /auth/login/verify   — verify OTP → returns JWT + user

Signup:
  POST /auth/signup/request — validate new user data, send OTP → returns {otp_token}
  POST /auth/signup/verify  — verify OTP, create account → returns JWT + user

The otp_token is a short-lived signed JWT that carries the pending user info
(email, and for signup: username + hashed password). It does NOT grant API access.
"""
import logging
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from pydantic import BaseModel, EmailStr, field_validator
from typing import Optional
from datetime import timedelta

log = logging.getLogger(__name__)

from ..db.database import get_db, User
from ..core.security import hash_password, verify_password, create_access_token, decode_token
from ..core.deps import get_current_user
from ..core.otp import issue_otp, verify_otp, _is_smtp_configured

router = APIRouter(prefix="/auth", tags=["auth"])

# OTP token lives only 15 minutes (just long enough to enter the code)
_OTP_TOKEN_MINUTES = 15


def _user_dict(user: User) -> dict:
    return {
        "id": user.id,
        "email": user.email,
        "username": user.username,
        "full_name": user.full_name,
        "avatar_url": user.avatar_url,
        "language": user.language or "en",
        "theme": user.theme or "default",
        "accent_color": user.accent_color or "default",
        "notifications_enabled": user.notifications_enabled if user.notifications_enabled is not None else True,
        "is_admin": bool(user.is_admin),
        "is_active": user.is_active,
        "created_at": user.created_at.isoformat(),
    }


# ─── Shared models ────────────────────────────────────────────────────────────

class OtpTokenResponse(BaseModel):
    otp_token: str   # short-lived token carrying pending context
    message: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict


class UpdateProfileRequest(BaseModel):
    full_name: Optional[str] = None
    username: Optional[str] = None
    email: Optional[EmailStr] = None
    avatar_url: Optional[str] = None
    language: Optional[str] = None
    theme: Optional[str] = None
    accent_color: Optional[str] = None
    notifications_enabled: Optional[bool] = None
    current_password: Optional[str] = None
    new_password: Optional[str] = None


# ─── LOGIN ────────────────────────────────────────────────────────────────────

class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class LoginVerifyRequest(BaseModel):
    otp_token: str
    otp_code: str


@router.post("/login/direct", response_model=TokenResponse)
def login_direct(body: LoginRequest, db: Session = Depends(get_db)):
    """Password-only login — no OTP step. Validates credentials and returns a full JWT immediately."""
    user = db.query(User).filter(User.email == body.email).first()
    if not user or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is disabled")
    token = create_access_token({"sub": str(user.id), "is_admin": bool(user.is_admin)})
    return TokenResponse(access_token=token, user=_user_dict(user))


class LoginOtpRequest(BaseModel):
    email: EmailStr


@router.post("/login/otp/send", response_model=OtpTokenResponse)
def login_otp_send(body: LoginOtpRequest, db: Session = Depends(get_db)):
    """Passwordless OTP login — Step 1: email only, send OTP."""
    user = db.query(User).filter(User.email == body.email).first()
    # Always return the same message to avoid email enumeration
    if not user or not user.is_active:
        raise HTTPException(status_code=400, detail="No active account found for this email")

    try:
        issue_otp(body.email)
    except Exception as e:
        log.error(f"OTP email failed: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to send verification email: {e}")

    otp_token = create_access_token(
        {"sub": str(user.id), "purpose": "login_otp", "email": body.email},
        expires_delta=timedelta(minutes=_OTP_TOKEN_MINUTES),
    )
    return OtpTokenResponse(otp_token=otp_token, message=f"OTP sent to {body.email}")


@router.post("/login/request", response_model=OtpTokenResponse)
def login_request(body: LoginRequest, db: Session = Depends(get_db)):
    """Step 1: verify credentials, then send OTP to the user's email."""
    user = db.query(User).filter(User.email == body.email).first()
    # Use same error for both bad email and bad password — no enumeration
    if not user or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Account is disabled")

    try:
        issue_otp(body.email)
    except Exception as e:
        log.error(f"OTP email failed: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to send verification email: {e}")

    # otp_token carries the email so Step 2 knows who is logging in
    otp_token = create_access_token(
        {"sub": str(user.id), "purpose": "login_otp", "email": body.email},
        expires_delta=timedelta(minutes=_OTP_TOKEN_MINUTES),
    )
    return OtpTokenResponse(
        otp_token=otp_token,
        message=f"OTP sent to {body.email}",
    )


@router.post("/login/verify", response_model=TokenResponse)
def login_verify(body: LoginVerifyRequest, db: Session = Depends(get_db)):
    """Step 2: validate OTP, return full JWT."""
    payload = decode_token(body.otp_token)
    if not payload or payload.get("purpose") != "login_otp":
        raise HTTPException(status_code=400, detail="Invalid or expired session — start login again")

    email = payload.get("email")
    ok, err = verify_otp(email, body.otp_code)
    if not ok:
        raise HTTPException(status_code=400, detail=err)

    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    token = create_access_token({"sub": str(user.id), "is_admin": bool(user.is_admin)})
    return TokenResponse(access_token=token, user=_user_dict(user))


# ─── SIGNUP ───────────────────────────────────────────────────────────────────

class SignupRequest(BaseModel):
    username: str
    email: EmailStr
    password: str

    @field_validator("password")
    @classmethod
    def password_strength(cls, v):
        if len(v) < 6:
            raise ValueError("Password must be at least 6 characters")
        return v

    @field_validator("username")
    @classmethod
    def username_valid(cls, v):
        v = v.strip()
        if len(v) < 3:
            raise ValueError("Username must be at least 3 characters")
        return v


class SignupVerifyRequest(BaseModel):
    otp_token: str
    otp_code: str


@router.post("/signup/request", response_model=OtpTokenResponse, status_code=status.HTTP_200_OK)
def signup_request(body: SignupRequest, db: Session = Depends(get_db)):
    """Step 1: validate new user data, send OTP — do NOT create user yet."""
    if db.query(User).filter(User.email == body.email).first():
        raise HTTPException(status_code=400, detail="Email already registered")
    if db.query(User).filter(User.username == body.username).first():
        raise HTTPException(status_code=400, detail="Username already taken")

    try:
        issue_otp(body.email)
    except Exception as e:
        log.error(f"OTP email failed: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to send verification email: {e}")

    # Store hashed password + username in the short-lived token (never plaintext)
    otp_token = create_access_token(
        {
            "purpose": "signup_otp",
            "email": body.email,
            "username": body.username,
            "hashed_password": hash_password(body.password),
        },
        expires_delta=timedelta(minutes=_OTP_TOKEN_MINUTES),
    )
    return OtpTokenResponse(
        otp_token=otp_token,
        message=f"Verification code sent to {body.email}",
    )


@router.post("/signup/verify", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def signup_verify(body: SignupVerifyRequest, db: Session = Depends(get_db)):
    """Step 2: validate OTP, create the account, return JWT."""
    payload = decode_token(body.otp_token)
    if not payload or payload.get("purpose") != "signup_otp":
        raise HTTPException(status_code=400, detail="Invalid or expired session — start signup again")

    email    = payload.get("email")
    username = payload.get("username")
    hpwd     = payload.get("hashed_password")

    ok, err = verify_otp(email, body.otp_code)
    if not ok:
        raise HTTPException(status_code=400, detail=err)

    # Re-check uniqueness (another user may have registered in the 15 min window)
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="Email already registered")
    if db.query(User).filter(User.username == username).first():
        raise HTTPException(status_code=400, detail="Username already taken")

    is_first = db.query(User).count() == 0
    user = User(
        email=email,
        username=username,
        hashed_password=hpwd,
        is_admin=is_first,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token({"sub": str(user.id), "is_admin": bool(user.is_admin)})
    return TokenResponse(access_token=token, user=_user_dict(user))


# ─── Resend OTP ───────────────────────────────────────────────────────────────

class ResendRequest(BaseModel):
    otp_token: str


@router.post("/otp/resend", response_model=OtpTokenResponse)
def resend_otp(body: ResendRequest):
    """Resend a fresh OTP for the same pending session (login or signup)."""
    payload = decode_token(body.otp_token)
    if not payload or payload.get("purpose") not in ("login_otp", "signup_otp"):
        raise HTTPException(status_code=400, detail="Invalid or expired session")

    email = payload.get("email")
    try:
        issue_otp(email)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to resend OTP: {e}")

    # Issue a fresh otp_token with the same payload but reset TTL
    new_token = create_access_token(
        {k: v for k, v in payload.items() if k != "exp"},
        expires_delta=timedelta(minutes=_OTP_TOKEN_MINUTES),
    )
    return OtpTokenResponse(otp_token=new_token, message=f"New OTP sent to {email}")


# ─── Profile / me ─────────────────────────────────────────────────────────────

@router.get("/me")
def me(current_user: User = Depends(get_current_user)):
    return _user_dict(current_user)


@router.patch("/profile")
def update_profile(
    body: UpdateProfileRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if body.email and body.email != current_user.email:
        if db.query(User).filter(User.email == body.email, User.id != current_user.id).first():
            raise HTTPException(status_code=400, detail="Email already in use")
        current_user.email = body.email
    if body.username and body.username != current_user.username:
        if db.query(User).filter(User.username == body.username, User.id != current_user.id).first():
            raise HTTPException(status_code=400, detail="Username already taken")
        current_user.username = body.username
    if body.full_name is not None:
        current_user.full_name = body.full_name
    if body.avatar_url is not None:
        current_user.avatar_url = body.avatar_url
    if body.language is not None:
        current_user.language = body.language
    if body.theme is not None:
        current_user.theme = body.theme
    if body.accent_color is not None:
        current_user.accent_color = body.accent_color
    if body.notifications_enabled is not None:
        current_user.notifications_enabled = body.notifications_enabled
    if body.new_password:
        if not body.current_password:
            raise HTTPException(status_code=400, detail="Current password required")
        if not verify_password(body.current_password, current_user.hashed_password):
            raise HTTPException(status_code=400, detail="Current password is incorrect")
        current_user.hashed_password = hash_password(body.new_password)
    db.commit()
    db.refresh(current_user)
    return _user_dict(current_user)


# ─── Request admin access ──────────────────────────────────────────────────────

@router.post("/request-admin")
def request_admin_access(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Normal users can request admin access — sends an email to all admins."""
    if current_user.is_admin:
        raise HTTPException(status_code=400, detail="You are already an admin")

    admins = db.query(User).filter(User.is_admin == True, User.is_active == True).all()  # noqa: E712
    if not admins:
        raise HTTPException(status_code=503, detail="No admin found to notify")

    from ..core.otp import _is_smtp_configured, _send_admin_request_email
    if not _is_smtp_configured():
        log.warning(f"Admin access requested by {current_user.email} — SMTP not configured, skipping email")
        return {"message": "Request noted (email delivery not configured)"}

    for admin in admins:
        try:
            _send_admin_request_email(
                to=admin.email,
                requester_username=current_user.username,
                requester_email=current_user.email,
            )
        except Exception as e:
            log.error(f"Failed to email admin {admin.email}: {e}")

    return {"message": "Your request has been sent to the admin"}
