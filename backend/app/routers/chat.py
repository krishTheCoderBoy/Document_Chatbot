"""
Chat endpoints — RAG Q&A over ingested documents.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.rag_engine import chat_with_document
from ..core.config import AVAILABLE_MODELS, settings
from ..db.database import (
    ChatMessage, ChatSession, Document, User, get_db,
)

log = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat"])


@router.get("/models")
def list_models():
    """Return all OpenRouter free models with availability status."""
    key_configured = bool(settings.OPENROUTER_API_KEY)
    return {
        "default_provider": settings.LLM_PROVIDER,
        "default_model":    settings.LLM_MODEL,
        "models": [
            {**m.dict(), "available": key_configured}
            for m in AVAILABLE_MODELS
        ],
    }


class AskRequest(BaseModel):
    document_id: int
    question: str
    session_id: int | None = None
    top_k: int = 6
    # Per-request model override — if omitted the server .env defaults are used
    provider: str | None = None
    model_id: str | None = None


class AskResponse(BaseModel):
    answer: str
    sources: list
    session_id: int
    message_id: int
    model_used: str = ""


@router.post("/ask", response_model=AskResponse)
def ask(
    body: AskRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Verify document ownership
    doc = db.query(Document).filter(
        Document.id == body.document_id,
        Document.user_id == current_user.id,
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    if doc.status != "ready":
        raise HTTPException(
            status_code=400,
            detail=f"Document is not ready yet (status: {doc.status})",
        )

    # Get or create session
    session = None
    if body.session_id:
        session = db.query(ChatSession).filter(
            ChatSession.id == body.session_id,
            ChatSession.user_id == current_user.id,
        ).first()
    if not session:
        session = ChatSession(
            user_id=current_user.id,
            document_id=body.document_id,
            title=body.question[:60],
        )
        db.add(session)
        db.commit()
        db.refresh(session)

    # RAG — pass per-request model override if supplied
    answer, source_chunks = chat_with_document(
        collection_name=doc.collection_name,
        question=body.question,
        top_k=body.top_k,
        provider=body.provider,
        model=body.model_id,
    )

    # Prepare source summaries for the response
    sources = []
    for chunk in source_chunks:
        meta = chunk["metadata"]
        src = {
            "text_preview": chunk["text"][:300],
            "score": chunk["score"],
            "item_type": meta.get("item_type", "text"),
        }
        if "page" in meta:
            src["page"] = meta["page"]
        if "slide" in meta:
            src["slide"] = meta["slide"]
        if "sheet_name" in meta:
            src["sheet_name"] = meta["sheet_name"]
        if "section_hint" in meta:
            src["section_hint"] = meta["section_hint"]
        sources.append(src)

    # Persist messages
    user_msg = ChatMessage(
        session_id=session.id, role="user", content=body.question
    )
    db.add(user_msg)

    used_provider = body.provider or settings.LLM_PROVIDER
    used_model    = body.model_id  or settings.LLM_MODEL
    # Attach model info into sources payload so the frontend can display it
    sources_with_meta = {
        "model_used": f"{used_provider}/{used_model}",
        "items": sources,
    }

    bot_msg = ChatMessage(
        session_id=session.id,
        role="assistant",
        content=answer,
        sources=json.dumps(sources_with_meta),
    )
    db.add(bot_msg)
    db.commit()
    db.refresh(bot_msg)

    return AskResponse(
        answer=answer,
        sources=sources,          # flat list for the response
        session_id=session.id,
        message_id=bot_msg.id,
        model_used=f"{used_provider}/{used_model}",
    )


@router.get("/sessions")
def list_sessions(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    sessions = (
        db.query(ChatSession)
        .filter(ChatSession.user_id == current_user.id)
        .order_by(ChatSession.created_at.desc())
        .all()
    )
    return [
        {
            "id": s.id,
            "document_id": s.document_id,
            "title": s.title,
            "created_at": s.created_at.isoformat(),
        }
        for s in sessions
    ]


@router.get("/sessions/{session_id}/messages")
def get_messages(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.query(ChatSession).filter(
        ChatSession.id == session_id,
        ChatSession.user_id == current_user.id,
    ).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    messages = (
        db.query(ChatMessage)
        .filter(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.asc())
        .all()
    )
    result = []
    for m in messages:
        raw = json.loads(m.sources) if m.sources else {}
        # Handle both old flat-list format and new dict format
        if isinstance(raw, list):
            items = raw
            model_used = ""
        else:
            items = raw.get("items", [])
            model_used = raw.get("model_used", "")
        result.append({
            "id": m.id,
            "role": m.role,
            "content": m.content,
            "sources": items,
            "model_used": model_used,
            "created_at": m.created_at.isoformat(),
        })
    return result


@router.delete("/sessions/{session_id}")
def delete_session(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = db.query(ChatSession).filter(
        ChatSession.id == session_id,
        ChatSession.user_id == current_user.id,
    ).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    db.query(ChatMessage).filter(ChatMessage.session_id == session_id).delete()
    db.delete(session)
    db.commit()
    return {"message": "Session deleted"}


# ─── File Upload Endpoints ────────────────────────────────────────────────────

@router.post("/upload-files")
async def upload_files(
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Handle file uploads - save to storage and create document records."""
    if not files:
        raise HTTPException(status_code=400, detail="No files provided")

    uploaded = []
    upload_dir = Path(settings.UPLOAD_DIR) / f"user_{current_user.id}"
    upload_dir.mkdir(parents=True, exist_ok=True)

    for file in files:
        try:
            file_path = upload_dir / file.filename
            content = await file.read()
            file_path.write_bytes(content)
            
            # Create a document record in the database
            doc = Document(
                user_id=current_user.id,
                original_name=file.filename,
                file_path=str(file_path),
                status="uploaded",  # Mark as uploaded, can be "ready" after processing
                total_chunks=0,
                collection_name=f"doc_{current_user.id}_{int(datetime.now(timezone.utc).timestamp() * 1000)}",
            )
            db.add(doc)
            db.commit()
            db.refresh(doc)
            
            uploaded.append({
                "filename": file.filename,
                "size": len(content),
                "path": str(file_path),
                "document_id": doc.id,
                "status": doc.status,
            })
            log.info(f"Uploaded file: {file.filename} ({len(content)} bytes) - Doc ID: {doc.id}")
        except Exception as e:
            log.error(f"Failed to upload {file.filename}: {e}")
            continue

    return {
        "success": len(uploaded),
        "total": len(files),
        "files": uploaded,
    }


@router.post("/upload-screenshot")
async def upload_screenshot(
    screenshot: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """Handle screenshot uploads."""
    if not screenshot:
        raise HTTPException(status_code=400, detail="No screenshot provided")

    try:
        upload_dir = Path(settings.UPLOAD_DIR) / f"user_{current_user.id}" / "screenshots"
        upload_dir.mkdir(parents=True, exist_ok=True)

        # Generate filename with timestamp
        timestamp = datetime.now(timezone.utc).isoformat()
        filename = f"screenshot_{timestamp.replace(':', '-')}.png"
        file_path = upload_dir / filename

        content = await screenshot.read()
        file_path.write_bytes(content)

        log.info(f"Uploaded screenshot: {filename} ({len(content)} bytes)")
        
        return {
            "success": True,
            "filename": filename,
            "size": len(content),
            "path": str(file_path),
        }
    except Exception as e:
        log.error(f"Failed to upload screenshot: {e}")
        raise HTTPException(status_code=400, detail=f"Screenshot upload failed: {str(e)}")


@router.post("/transcribe")
async def transcribe_audio(
    audio: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """Transcribe audio using a speech-to-text service."""
    if not audio:
        raise HTTPException(status_code=400, detail="No audio file provided")

    try:
        audio_content = await audio.read()
        
        # Try using OpenAI's Whisper API via OpenRouter or similar
        # For now, return a placeholder that can be integrated with a real service
        log.info(f"Received audio file: {audio.filename} ({len(audio_content)} bytes)")
        
        # Placeholder - in production, use actual speech-to-text API
        # Example: import openai; result = openai.Audio.transcribe("whisper-1", audio_file)
        
        # For demo purposes, return a sample transcription
        # In production, integrate with Whisper API or similar
        sample_text = f"[Audio transcription would go here - {len(audio_content)} bytes received]"
        
        return {
            "success": True,
            "text": sample_text,
            "duration": len(audio_content) / 16000,  # Approximate duration
            "language": "en",
        }
    except Exception as e:
        log.error(f"Failed to transcribe audio: {e}")
        raise HTTPException(status_code=400, detail=f"Transcription failed: {str(e)}")
