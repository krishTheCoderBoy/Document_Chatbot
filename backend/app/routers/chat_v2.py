"""
Chat V2 — AI document workspace chat endpoints.
Handles: new chat, messages with context priority, file uploads, file search,
screenshot context, reference chat, voice/transcription, history.
"""
from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.rag_engine import (
    chat_with_context,
    ingest_extraction_result,
    search_documents,
    summarize_chat_for_reference,
)
from ..core.config import AVAILABLE_MODELS, settings
from ..db.database import (
    Chat, ChatContext, Document, KnowledgeBase, Message, Note, User, get_db,
)
from ..extraction import extract_document

log = logging.getLogger(__name__)
router = APIRouter(prefix="/chat", tags=["chat-v2"])

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".doc", ".xlsx", ".xls", ".csv", ".txt", ".pptx", ".png", ".jpg", ".jpeg"}


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _doc_ids_from_json(json_str: str) -> List[int]:
    try:
        return json.loads(json_str or "[]")
    except Exception:
        return []


def _get_chat_or_404(chat_id: int, user_id: int, db: Session) -> Chat:
    chat = db.query(Chat).filter(Chat.id == chat_id, Chat.user_id == user_id).first()
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    return chat


def _serialize_message(m: Message) -> dict:
    meta = json.loads(m.metadata_json or "{}")
    return {
        "id": m.id,
        "chat_id": m.chat_id,
        "role": m.role,
        "content": m.content,
        "sources": meta.get("sources", []),
        "context_type": meta.get("context_type", ""),
        "model_used": meta.get("model_used", ""),
        "created_at": m.created_at.isoformat(),
    }


def _serialize_chat(c: Chat) -> dict:
    return {
        "id": c.id,
        "title": c.title,
        "document_ids": _doc_ids_from_json(c.document_ids),
        "knowledge_base_id": c.knowledge_base_id,
        "reference_chat_id": c.reference_chat_id,
        "created_at": c.created_at.isoformat(),
        "updated_at": c.updated_at.isoformat(),
    }


# ─── Chat lifecycle ───────────────────────────────────────────────────────────

@router.post("/create")
def create_chat(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a fresh chat session with empty context."""
    chat = Chat(
        user_id=current_user.id,
        title="New Chat",
        document_ids="[]",
        knowledge_base_id=None,
        reference_chat_id=None,
    )
    db.add(chat)
    db.commit()
    db.refresh(chat)
    return {
        "chat_id": chat.id,
        "document_ids": [],
        "knowledge_base_id": None,
        "reference_chat_id": None,
        "messages": [],
    }


class SendMessageRequest(BaseModel):
    chat_id: int
    question: str
    top_k: int = 6
    model_id: Optional[str] = None
    # Optional context overrides per message (e.g. transient screenshot text)
    screenshot_text: Optional[str] = None


@router.post("/message")
def send_message(
    body: SendMessageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send a message in a chat session. Context is resolved from chat state."""
    chat = _get_chat_or_404(body.chat_id, current_user.id, db)

    doc_ids = _doc_ids_from_json(chat.document_ids)

    # Resolve document collection names
    doc_collections = []
    if doc_ids:
        docs = db.query(Document).filter(
            Document.id.in_(doc_ids),
            Document.user_id == current_user.id,
            Document.status == "ready",
        ).all()
        doc_collections = [d.collection_name for d in docs if d.collection_name]

    # Resolve KB collection
    kb_collection = None
    if chat.knowledge_base_id:
        kb = db.query(KnowledgeBase).filter(
            KnowledgeBase.id == chat.knowledge_base_id,
            KnowledgeBase.user_id == current_user.id,
        ).first()
        if kb:
            kb_collection = kb.collection_name

    # Resolve reference chat summary
    ref_summary = None
    if chat.reference_chat_id:
        ref_messages = (
            db.query(Message)
            .filter(Message.chat_id == chat.reference_chat_id)
            .order_by(Message.created_at.asc())
            .all()
        )
        if ref_messages:
            ref_summary = summarize_chat_for_reference(
                [{"role": m.role, "content": m.content} for m in ref_messages],
                model=body.model_id or settings.LLM_MODEL,
            )

    # Notes collection for this user
    notes_collection = f"notes_user_{current_user.id}"

    answer, source_chunks, context_type = chat_with_context(
        question=body.question,
        screenshot_text=body.screenshot_text,
        document_collections=doc_collections or None,
        kb_collection=kb_collection,
        reference_chat_summary=ref_summary,
        notes_collection=notes_collection,
        top_k=body.top_k,
        model=body.model_id,
    )

    # Serialize sources
    sources = []
    for chunk in source_chunks:
        meta = chunk.get("metadata", {})
        src = {
            "text_preview": chunk["text"][:300],
            "score": chunk.get("score", 0),
            "item_type": meta.get("item_type", "text"),
            "source_doc": meta.get("source_doc", ""),
        }
        for loc_key in ("page", "slide", "sheet_name", "section_hint", "title"):
            if loc_key in meta:
                src[loc_key] = meta[loc_key]
        sources.append(src)

    model_used = body.model_id or settings.LLM_MODEL

    # Auto-title first message
    if chat.title == "New Chat":
        chat.title = body.question[:60]

    chat.updated_at = datetime.now(timezone.utc)

    # Persist user message
    user_msg = Message(chat_id=chat.id, role="user", content=body.question)
    db.add(user_msg)

    # Persist assistant message with metadata
    bot_msg = Message(
        chat_id=chat.id,
        role="assistant",
        content=answer,
        metadata_json=json.dumps({
            "context_type": context_type,
            "model_used": model_used,
            "sources": sources,
        }),
    )
    db.add(bot_msg)
    db.commit()
    db.refresh(bot_msg)

    return {
        "answer": answer,
        "sources": sources,
        "context_type": context_type,
        "model_used": model_used,
        "chat_id": chat.id,
        "message_id": bot_msg.id,
    }


# ─── File upload into chat ────────────────────────────────────────────────────

@router.post("/upload-files")
async def upload_files_to_chat(
    chat_id: int = Form(...),
    files: List[UploadFile] = File(...),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Upload files into a chat session. Appends to existing doc context (does not replace).
    Triggers background extraction and embedding.
    """
    chat = _get_chat_or_404(chat_id, current_user.id, db)
    existing_ids = _doc_ids_from_json(chat.document_ids)

    upload_dir = Path(settings.UPLOAD_DIR) / f"user_{current_user.id}"
    upload_dir.mkdir(parents=True, exist_ok=True)

    uploaded = []
    for file in files:
        ext = Path(file.filename).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            continue

        safe_name = f"{uuid.uuid4().hex}{ext}"
        file_path = upload_dir / safe_name
        content = await file.read()
        file_path.write_bytes(content)

        collection_name = f"doc_{current_user.id}_{uuid.uuid4().hex}"
        doc = Document(
            user_id=current_user.id,
            filename=safe_name,
            original_name=file.filename,
            file_format=ext,
            collection_name=collection_name,
            status="processing",
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)

        # Add to chat's document_ids
        existing_ids.append(doc.id)
        chat.document_ids = json.dumps(existing_ids)
        chat.updated_at = datetime.now(timezone.utc)
        db.commit()

        # Background processing (uses its own DB session)
        background_tasks.add_task(_process_document, doc.id, str(file_path))

        uploaded.append({
            "document_id": doc.id,
            "original_name": file.filename,
            "status": "processing",
        })

    return {"uploaded": uploaded, "chat_document_ids": existing_ids}


async def _process_document(doc_id: int, file_path: str):
    """Background: extract and ingest a document."""
    from ..db.database import SessionLocal
    db2 = SessionLocal()
    try:
        doc = db2.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            return
        result = extract_document(file_path)
        from ..core.rag_engine import ingest_extraction_result
        total = ingest_extraction_result(doc.collection_name, result)
        doc.total_chunks = total
        doc.status = "ready"
        db2.commit()
    except Exception as e:
        log.error(f"Document processing failed for doc {doc_id}: {e}")
        doc = db2.query(Document).filter(Document.id == doc_id).first()
        if doc:
            doc.status = "error"
            doc.error_msg = str(e)
            db2.commit()
    finally:
        db2.close()


# ─── Search inside uploaded docs ─────────────────────────────────────────────

class SearchRequest(BaseModel):
    chat_id: int
    query: str
    top_k: int = 10


@router.post("/search-files")
def search_files(
    body: SearchRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Semantic search across all documents attached to a chat."""
    chat = _get_chat_or_404(body.chat_id, current_user.id, db)
    doc_ids = _doc_ids_from_json(chat.document_ids)
    if not doc_ids:
        return {"results": [], "message": "No documents attached to this chat."}

    docs = db.query(Document).filter(
        Document.id.in_(doc_ids),
        Document.user_id == current_user.id,
        Document.status == "ready",
    ).all()

    collections = [d.collection_name for d in docs if d.collection_name]
    doc_name_map = {d.collection_name: d.original_name for d in docs}

    results = search_documents(collections, body.query, top_k=body.top_k)
    enriched = []
    for r in results:
        meta = r.get("metadata", {})
        enriched.append({
            "document_name": doc_name_map.get(r.get("_col", ""), "Unknown"),
            "text_preview": r["text"][:400],
            "score": r["score"],
            "page": meta.get("page"),
            "slide": meta.get("slide"),
            "sheet_name": meta.get("sheet_name"),
            "item_type": meta.get("item_type", "text"),
        })
    return {"results": enriched, "query": body.query}


# ─── Screenshot context ───────────────────────────────────────────────────────

@router.post("/screenshot")
async def upload_screenshot(
    chat_id: int = Form(...),
    screenshot: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Upload a screenshot. Runs OCR and stores extracted text as transient context.
    Returns extracted_text so the frontend can include it in the next message.
    """
    chat = _get_chat_or_404(chat_id, current_user.id, db)

    ss_dir = Path(settings.UPLOAD_DIR) / f"user_{current_user.id}" / "screenshots"
    ss_dir.mkdir(parents=True, exist_ok=True)

    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    filename = f"ss_{ts}.png"
    file_path = ss_dir / filename
    content = await screenshot.read()
    file_path.write_bytes(content)

    # OCR via extraction pipeline
    extracted_text = ""
    try:
        result = extract_document(str(file_path))
        items = result.get("items", [])
        parts = []
        for item in items:
            raw = item.get("content", "")
            if isinstance(raw, dict):
                raw = raw.get("ocr_text", "") or str(raw)
            parts.append(str(raw).strip())
        extracted_text = "\n".join(p for p in parts if p)
    except Exception as e:
        log.warning(f"Screenshot OCR failed: {e}")
        extracted_text = "[Could not extract text from screenshot]"

    # Save context record
    ctx = ChatContext(
        chat_id=chat.id,
        context_type="screenshot",
        screenshot_path=str(file_path),
    )
    db.add(ctx)
    db.commit()

    return {
        "filename": filename,
        "extracted_text": extracted_text,
        "context_type": "screenshot",
    }


# ─── Reference chat ───────────────────────────────────────────────────────────

class SetReferenceRequest(BaseModel):
    chat_id: int
    reference_chat_id: int


@router.post("/reference")
def set_reference_chat(
    body: SetReferenceRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Set a previous chat as reference context for the current chat."""
    chat = _get_chat_or_404(body.chat_id, current_user.id, db)
    ref = db.query(Chat).filter(
        Chat.id == body.reference_chat_id,
        Chat.user_id == current_user.id,
    ).first()
    if not ref:
        raise HTTPException(status_code=404, detail="Reference chat not found")

    chat.reference_chat_id = body.reference_chat_id
    chat.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"chat_id": chat.id, "reference_chat_id": body.reference_chat_id}


# ─── Voice transcription ──────────────────────────────────────────────────────

@router.post("/voice")
async def transcribe_voice(
    audio: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """
    Receive audio, run speech-to-text, return transcript.
    Uses OpenAI Whisper via OpenRouter if key is available.
    """
    content = await audio.read()

    # Save temp file
    tmp_dir = Path(settings.UPLOAD_DIR) / f"user_{current_user.id}" / "voice"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    audio_path = tmp_dir / f"voice_{ts}.webm"
    audio_path.write_bytes(content)

    transcript = ""
    if settings.OPENROUTER_API_KEY:
        try:
            from openai import OpenAI
            client = OpenAI(
                api_key=settings.OPENROUTER_API_KEY,
                base_url="https://openrouter.ai/api/v1",
            )
            with open(audio_path, "rb") as f:
                response = client.audio.transcriptions.create(
                    model="openai/whisper-1",
                    file=f,
                )
            transcript = response.text
        except Exception as e:
            log.warning(f"Whisper transcription failed: {e}")
            transcript = ""

    if not transcript:
        transcript = "[Voice transcription unavailable — please type your message]"

    return {"text": transcript, "success": bool(transcript)}


# ─── Chat history ─────────────────────────────────────────────────────────────

@router.get("/history")
def get_history(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return all chats grouped by date (today, yesterday, older)."""
    chats = (
        db.query(Chat)
        .filter(Chat.user_id == current_user.id)
        .order_by(Chat.updated_at.desc())
        .all()
    )

    now = datetime.now(timezone.utc).date()
    groups: dict[str, list] = {"Today": [], "Yesterday": [], "Older": []}
    for c in chats:
        chat_date = c.updated_at.date() if c.updated_at else c.created_at.date()
        delta = (now - chat_date).days
        if delta == 0:
            groups["Today"].append(_serialize_chat(c))
        elif delta == 1:
            groups["Yesterday"].append(_serialize_chat(c))
        else:
            groups["Older"].append(_serialize_chat(c))

    return {"groups": groups}


@router.get("/{chat_id}")
def get_chat(
    chat_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return a full chat with all messages and context."""
    chat = _get_chat_or_404(chat_id, current_user.id, db)
    messages = (
        db.query(Message)
        .filter(Message.chat_id == chat_id)
        .order_by(Message.created_at.asc())
        .all()
    )

    doc_ids = _doc_ids_from_json(chat.document_ids)
    docs_info = []
    if doc_ids:
        docs = db.query(Document).filter(
            Document.id.in_(doc_ids),
            Document.user_id == current_user.id,
        ).all()
        docs_info = [{"id": d.id, "name": d.original_name, "status": d.status} for d in docs]

    kb_info = None
    if chat.knowledge_base_id:
        kb = db.query(KnowledgeBase).filter(KnowledgeBase.id == chat.knowledge_base_id).first()
        if kb:
            kb_info = {"id": kb.id, "name": kb.name}

    ref_info = None
    if chat.reference_chat_id:
        ref = db.query(Chat).filter(Chat.id == chat.reference_chat_id).first()
        if ref:
            ref_info = {"id": ref.id, "title": ref.title}

    return {
        **_serialize_chat(chat),
        "messages": [_serialize_message(m) for m in messages],
        "documents": docs_info,
        "knowledge_base": kb_info,
        "reference_chat": ref_info,
    }


@router.delete("/{chat_id}")
def delete_chat(
    chat_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    chat = _get_chat_or_404(chat_id, current_user.id, db)
    db.query(Message).filter(Message.chat_id == chat_id).delete()
    db.query(ChatContext).filter(ChatContext.chat_id == chat_id).delete()
    db.delete(chat)
    db.commit()
    return {"message": "Chat deleted"}


# ─── Knowledge base attachment ────────────────────────────────────────────────

class SetKBRequest(BaseModel):
    chat_id: int
    knowledge_base_id: int


@router.post("/set-knowledge-base")
def set_knowledge_base(
    body: SetKBRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Attach a knowledge base to a chat session."""
    chat = _get_chat_or_404(body.chat_id, current_user.id, db)
    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == body.knowledge_base_id,
        KnowledgeBase.user_id == current_user.id,
    ).first()
    if not kb:
        raise HTTPException(status_code=404, detail="Knowledge base not found")
    chat.knowledge_base_id = body.knowledge_base_id
    chat.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"chat_id": chat.id, "knowledge_base": {"id": kb.id, "name": kb.name}}


@router.get("/models/list")
def list_models():
    key_configured = bool(settings.OPENROUTER_API_KEY)
    return {
        "default_model": settings.LLM_MODEL,
        "models": [{**m.dict(), "available": key_configured} for m in AVAILABLE_MODELS],
    }
