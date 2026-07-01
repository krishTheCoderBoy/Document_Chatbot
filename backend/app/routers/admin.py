"""
Admin-only endpoints.
All routes require is_admin=True; get_admin_user dependency enforces this.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..core.deps import get_admin_user, get_current_user
from ..db.database import Chat, ChatSession, Message, ChatMessage, MessageFeedback, User, Document, get_db

router = APIRouter(prefix="/admin", tags=["admin"])


# ─── Helpers ─────────────────────────────────────────────────────────────────

def _user_dict(u: User) -> dict:
    return {
        "id": u.id,
        "username": u.username,
        "email": u.email,
        "full_name": u.full_name,
        "is_admin": bool(u.is_admin),
        "is_active": bool(u.is_active),
        "created_at": u.created_at.isoformat() if u.created_at else None,
    }


def _since(days: Optional[int]) -> Optional[datetime]:
    if days is None:
        return None
    return datetime.now(timezone.utc) - timedelta(days=days)


# ─── Users management ─────────────────────────────────────────────────────────

@router.get("/users")
def list_users(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    users = db.query(User).order_by(User.created_at.desc()).all()
    result = []
    for u in users:
        chat_count = (
            db.query(Chat).filter(Chat.user_id == u.id).count()
            + db.query(ChatSession).filter(ChatSession.user_id == u.id).count()
        )
        msg_new = (
            db.query(Message)
            .join(Chat, Message.chat_id == Chat.id)
            .filter(Chat.user_id == u.id, Message.role == "user")
            .count()
        )
        msg_old = (
            db.query(ChatMessage)
            .join(ChatSession, ChatMessage.session_id == ChatSession.id)
            .filter(ChatSession.user_id == u.id, ChatMessage.role == "user")
            .count()
        )
        doc_count = db.query(Document).filter(Document.user_id == u.id).count()
        d = _user_dict(u)
        d["chat_count"] = chat_count
        d["message_count"] = msg_new + msg_old
        d["document_count"] = doc_count
        result.append(d)
    return {"users": result, "total": len(result)}


@router.patch("/users/{user_id}/toggle-admin")
def toggle_admin(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot change your own admin status")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.is_admin = not user.is_admin
    db.commit()
    return {"id": user.id, "is_admin": user.is_admin}


@router.patch("/users/{user_id}/toggle-active")
def toggle_active(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot deactivate your own account")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.is_active = not user.is_active
    db.commit()
    return {"id": user.id, "is_active": user.is_active}


# ─── Analytics ────────────────────────────────────────────────────────────────

@router.get("/analytics")
def analytics(
    period: str = "7d",
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    """
    period: 1d | 7d | 30d | 90d | all
    Unions both old (chat_sessions/chat_messages) and new (chats/messages) tables.
    """
    period_days = {"1d": 1, "7d": 7, "30d": 30, "90d": 90, "all": None}
    days = period_days.get(period)
    since = _since(days)

    # Strip timezone for SQLite naive datetime comparison
    since_naive = since.replace(tzinfo=None) if since else None

    # ── Total messages (user role) ─────────────────────────────────────────────
    q_new = db.query(Message).filter(Message.role == "user")
    q_old = db.query(ChatMessage).filter(ChatMessage.role == "user")
    if since_naive:
        q_new = q_new.filter(Message.created_at >= since_naive)
        q_old = q_old.filter(ChatMessage.created_at >= since_naive)
    total_messages = q_new.count() + q_old.count()

    # ── Total chats ────────────────────────────────────────────────────────────
    qc_new = db.query(Chat)
    qc_old = db.query(ChatSession)
    if since_naive:
        qc_new = qc_new.filter(Chat.created_at >= since_naive)
        qc_old = qc_old.filter(ChatSession.created_at >= since_naive)
    total_chats = qc_new.count() + qc_old.count()

    # ── Active users ───────────────────────────────────────────────────────────
    q_au_new = db.query(func.distinct(Chat.user_id))
    q_au_old = db.query(func.distinct(ChatSession.user_id))
    if since_naive:
        q_au_new = q_au_new.filter(Chat.created_at >= since_naive)
        q_au_old = q_au_old.filter(ChatSession.created_at >= since_naive)
    active_user_ids = set(r[0] for r in q_au_new.all()) | set(r[0] for r in q_au_old.all())
    active_users = len(active_user_ids)
    total_users = db.query(User).count()

    # ── Messages per day ───────────────────────────────────────────────────────
    chart_days = days if days else 30
    msg_per_day = []
    for i in range(chart_days - 1, -1, -1):
        day_start = datetime.now(timezone.utc).replace(
            hour=0, minute=0, second=0, microsecond=0, tzinfo=None
        ) - timedelta(days=i)
        day_end = day_start + timedelta(days=1)
        cnt_new = (
            db.query(Message)
            .filter(Message.role == "user", Message.created_at >= day_start, Message.created_at < day_end)
            .count()
        )
        cnt_old = (
            db.query(ChatMessage)
            .filter(ChatMessage.role == "user", ChatMessage.created_at >= day_start, ChatMessage.created_at < day_end)
            .count()
        )
        msg_per_day.append({"date": day_start.strftime("%b %d"), "count": cnt_new + cnt_old})

    # ── Model usage ────────────────────────────────────────────────────────────
    model_usage: dict[str, int] = {}

    # New table: metadata_json field
    q_new_asst = db.query(Message.metadata_json).filter(
        Message.role == "assistant", Message.metadata_json.isnot(None)
    )
    if since_naive:
        q_new_asst = q_new_asst.filter(Message.created_at >= since_naive)
    for (meta_json,) in q_new_asst.all():
        try:
            model = json.loads(meta_json).get("model_used", "unknown")
            model_usage[model] = model_usage.get(model, 0) + 1
        except Exception:
            pass

    # Old table: sources field (same JSON shape, has "model_used")
    q_old_asst = db.query(ChatMessage.sources).filter(
        ChatMessage.role == "assistant", ChatMessage.sources.isnot(None)
    )
    if since_naive:
        q_old_asst = q_old_asst.filter(ChatMessage.created_at >= since_naive)
    for (sources,) in q_old_asst.all():
        try:
            model = json.loads(sources).get("model_used", "unknown")
            # Strip "openrouter/" prefix for cleaner display
            model = model.replace("openrouter/", "")
            model_usage[model] = model_usage.get(model, 0) + 1
        except Exception:
            pass

    total_model_calls = sum(model_usage.values()) or 1
    model_stats = [
        {
            "model": m,
            "count": c,
            "percentage": round(c / total_model_calls * 100, 1),
        }
        for m, c in sorted(model_usage.items(), key=lambda x: -x[1])
    ]

    # ── Top users ──────────────────────────────────────────────────────────────
    user_counts: dict[int, int] = {}

    # New table
    q_tu_new = (
        db.query(Chat.user_id, func.count(Message.id).label("cnt"))
        .join(Message, Message.chat_id == Chat.id)
        .filter(Message.role == "user")
    )
    if since_naive:
        q_tu_new = q_tu_new.filter(Message.created_at >= since_naive)
    for uid, cnt in q_tu_new.group_by(Chat.user_id).all():
        user_counts[uid] = user_counts.get(uid, 0) + cnt

    # Old table
    q_tu_old = (
        db.query(ChatSession.user_id, func.count(ChatMessage.id).label("cnt"))
        .join(ChatMessage, ChatMessage.session_id == ChatSession.id)
        .filter(ChatMessage.role == "user")
    )
    if since_naive:
        q_tu_old = q_tu_old.filter(ChatMessage.created_at >= since_naive)
    for uid, cnt in q_tu_old.group_by(ChatSession.user_id).all():
        user_counts[uid] = user_counts.get(uid, 0) + cnt

    top_users = []
    for uid, msg_count in sorted(user_counts.items(), key=lambda x: -x[1])[:10]:
        u = db.query(User).filter(User.id == uid).first()
        if u:
            top_users.append({
                "id": u.id,
                "username": u.username,
                "email": u.email,
                "message_count": msg_count,
                "is_admin": bool(u.is_admin),
            })

    return {
        "overview": {
            "total_messages": total_messages,
            "total_chats": total_chats,
            "active_users": active_users,
            "total_users": total_users,
            "models_used": len(model_usage),
        },
        "messages_per_day": msg_per_day,
        "model_usage": model_stats,
        "top_users": top_users,
        "period": period,
    }


# ─── Feedback / survey analytics ─────────────────────────────────────────────

@router.get("/analytics/feedback")
def feedback_analytics(
    period: str = "7d",
    db: Session = Depends(get_db),
    _admin: User = Depends(get_admin_user),
):
    """
    Returns per-model like/dislike counts for the survey chart.
    Only accessible by admins.
    """
    period_days = {"1d": 1, "7d": 7, "30d": 30, "90d": 90, "all": None}
    days = period_days.get(period)
    since = _since(days)
    since_naive = since.replace(tzinfo=None) if since else None

    q = db.query(MessageFeedback)
    if since_naive:
        q = q.filter(MessageFeedback.created_at >= since_naive)

    rows = q.all()

    # Aggregate: { model -> {up: N, down: N} }
    stats: dict[str, dict] = {}
    for row in rows:
        model = (row.model_used or "unknown").replace("openrouter/", "")
        if model not in stats:
            stats[model] = {"model": model, "up": 0, "down": 0}
        if row.vote == "up":
            stats[model]["up"] += 1
        elif row.vote == "down":
            stats[model]["down"] += 1

    # Add total and satisfaction % for sorting
    result = []
    for m, s in stats.items():
        total = s["up"] + s["down"]
        result.append({
            "model": m,
            "up": s["up"],
            "down": s["down"],
            "total": total,
            "satisfaction": round(s["up"] / total * 100, 1) if total > 0 else 0,
        })

    result.sort(key=lambda x: -x["total"])

    return {
        "feedback": result,
        "total_votes": sum(r["total"] for r in result),
        "period": period,
    }


# ─── Admin settings ──────────────────────────────────────────────────────────

class AdminSettingsUpdate(BaseModel):
    allow_signup: Optional[bool] = None
    max_upload_mb: Optional[int] = None
    default_model: Optional[str] = None


# In-memory admin settings (extend to DB-backed if needed)
_admin_settings: dict = {
    "allow_signup": True,
    "max_upload_mb": 50,
    "default_model": "llama3.1:8b",
    "app_name": "Doc AI Workspace",
    "version": "2.0.0",
}


@router.get("/settings")
def get_admin_settings(_admin: User = Depends(get_admin_user)):
    return _admin_settings


@router.patch("/settings")
def update_admin_settings(
    body: AdminSettingsUpdate,
    _admin: User = Depends(get_admin_user),
):
    if body.allow_signup is not None:
        _admin_settings["allow_signup"] = body.allow_signup
    if body.max_upload_mb is not None:
        _admin_settings["max_upload_mb"] = body.max_upload_mb
    if body.default_model is not None:
        _admin_settings["default_model"] = body.default_model
    return _admin_settings
