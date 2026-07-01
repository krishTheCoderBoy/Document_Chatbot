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
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.crypto import decrypt_secret
from ..core.deps import get_current_user
from ..core.providers import ProviderCredentials, ProviderError, call_llm, call_llm_stream
from ..core.rag_engine import (
    chat_with_context,
    ingest_extraction_result,
    search_documents,
    summarize_chat_for_reference,
)
from ..core.config import AVAILABLE_MODELS, settings
from ..db.database import (
    APIUsageLog, Chat, ChatContext, Document, KnowledgeBase, Message, MessageFeedback,
    ChatMessage, Note, User, UserAPIKey, get_db,
)
from ..extraction import extract_document

log = logging.getLogger(__name__)
router = APIRouter(prefix="/chat/v2", tags=["chat-v2"])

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


def _resolve_user_key(user_api_key_id: Optional[int], user_id: int, db: Session) -> Optional[UserAPIKey]:
    """Returns the owned, active UserAPIKey row, or None if no key was requested (app-default path)."""
    if not user_api_key_id:
        return None
    row = db.query(UserAPIKey).filter(
        UserAPIKey.id == user_api_key_id,
        UserAPIKey.user_id == user_id,
        UserAPIKey.is_active == True,  # noqa: E712
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="API key not found or inactive")
    return row


def _credentials_from_key(row: UserAPIKey) -> ProviderCredentials:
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


def _log_usage(
    db: Session, user_id: int, key_row: Optional[UserAPIKey], chat_id: int,
    message_id: Optional[int], usage: dict, status: str = "success", error_message: Optional[str] = None,
) -> None:
    """Best-effort usage log insert. Only logs BYOK (user_api_key_id set) requests."""
    if key_row is None:
        return
    try:
        db.add(APIUsageLog(
            user_id=user_id,
            user_api_key_id=key_row.id,
            provider=key_row.provider,
            model=key_row.model_name,
            chat_id=chat_id,
            message_id=message_id,
            prompt_tokens=usage.get("prompt_tokens"),
            completion_tokens=usage.get("completion_tokens"),
            status=status,
            error_message=error_message,
        ))
        key_row.last_used_at = datetime.now(timezone.utc)
        db.commit()
    except Exception as e:
        log.error(f"Failed to write usage log: {e}")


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
        "is_archived": bool(c.is_archived) if hasattr(c, "is_archived") else False,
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
    # BYOK: id of a UserAPIKey to use instead of the application default. None = default (unchanged behavior).
    user_api_key_id: Optional[int] = None


@router.post("/message")
def send_message(
    body: SendMessageRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send a message in a chat session. Context is resolved from chat state."""
    chat = _get_chat_or_404(body.chat_id, current_user.id, db)
    key_row = _resolve_user_key(body.user_api_key_id, current_user.id, db)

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

    if key_row is None:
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
    else:
        from ..core.rag_engine import _build_prompt, retrieve, retrieve_from_text, retrieve_multi

        source_chunks = []
        context_type = "none"
        prompt_text = None
        if body.screenshot_text:
            source_chunks = retrieve_from_text(body.screenshot_text, body.question, top_k=body.top_k)
            extra = f"[Screenshot content extracted via OCR]\n{body.screenshot_text[:800]}"
            prompt_text = _build_prompt(body.question, source_chunks, extra_context=extra)
            context_type = "screenshot"
        elif doc_collections:
            source_chunks = retrieve_multi(doc_collections, body.question, top_k=body.top_k)
            if source_chunks:
                prompt_text = _build_prompt(body.question, source_chunks)
                context_type = "document"
        elif kb_collection:
            source_chunks = retrieve(kb_collection, body.question, top_k=body.top_k)
            if source_chunks:
                prompt_text = _build_prompt(body.question, source_chunks)
                context_type = "knowledge_base"
        elif ref_summary:
            extra = f"[Reference chat context]\n{ref_summary}"
            prompt_text = _build_prompt(body.question, [], extra_context=extra)
            context_type = "reference_chat"
        else:
            source_chunks = retrieve(notes_collection, body.question, top_k=body.top_k)
            if source_chunks:
                prompt_text = _build_prompt(body.question, source_chunks)
                context_type = "notes"

        if not prompt_text:
            answer = "Please upload a document or select a knowledge base from existing knowledge bases to start chatting."
            source_chunks = []
        else:
            creds = _credentials_from_key(key_row)
            try:
                answer, usage = call_llm([{"role": "user", "content": prompt_text}], creds)
                _log_usage(db, current_user.id, key_row, chat.id, None, usage)
            except ProviderError as e:
                answer = f"Provider error: {e}"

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

    provider_error = key_row is not None and answer.startswith("Provider error:")
    model_used = key_row.model_name if key_row is not None else (body.model_id or settings.LLM_MODEL)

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
        "provider_error": provider_error,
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
    """Return all non-archived chats grouped by date (today, yesterday, older)."""
    chats = (
        db.query(Chat)
        .filter(Chat.user_id == current_user.id, Chat.is_archived.is_(False))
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


# ─── Archive ──────────────────────────────────────────────────────────────────

class ArchiveRequest(BaseModel):
    chat_ids: list[int]


@router.post("/archive")
def archive_chats(
    body: ArchiveRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Archive one or more chats."""
    db.query(Chat).filter(
        Chat.id.in_(body.chat_ids),
        Chat.user_id == current_user.id,
    ).update({"is_archived": True}, synchronize_session=False)
    db.commit()
    return {"archived": body.chat_ids}


@router.post("/unarchive")
def unarchive_chats(
    body: ArchiveRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.query(Chat).filter(
        Chat.id.in_(body.chat_ids),
        Chat.user_id == current_user.id,
    ).update({"is_archived": False}, synchronize_session=False)
    db.commit()
    return {"unarchived": body.chat_ids}


@router.get("/archived")
def get_archived_chats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return all archived chats for this user."""
    chats = (
        db.query(Chat)
        .filter(Chat.user_id == current_user.id, Chat.is_archived.is_(True))
        .order_by(Chat.updated_at.desc())
        .all()
    )
    return {"chats": [_serialize_chat(c) for c in chats]}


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
    openrouter_ok = bool(settings.OPENROUTER_API_KEY)
    local_ok = bool(settings.LOCAL_LLM_URL)
    def _available(m):
        return local_ok if m.provider == "local" else openrouter_ok
    return {
        "default_model": settings.LLM_MODEL,
        "models": [{**m.dict(), "available": _available(m)} for m in AVAILABLE_MODELS],
    }


# ─── SSE Streaming endpoint ───────────────────────────────────────────────────

class StreamRequest(BaseModel):
    chat_id: int
    question: str
    top_k: int = 6
    model_id: Optional[str] = None
    screenshot_text: Optional[str] = None
    # BYOK: id of a UserAPIKey to use instead of the application default. None = default (unchanged behavior).
    user_api_key_id: Optional[int] = None


@router.post("/message/stream")
def stream_message(
    body: StreamRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    SSE streaming chat endpoint. Yields tokens as server-sent events.
    Saves full response to DB after streaming completes.
    The connection is independent — switching chats does not cancel it.
    """
    chat = _get_chat_or_404(body.chat_id, current_user.id, db)
    key_row = _resolve_user_key(body.user_api_key_id, current_user.id, db)
    # Decrypt credentials up front — the generator below is sync and must not touch
    # the request-scoped db session once it starts running.
    byok_creds = _credentials_from_key(key_row) if key_row is not None else None
    byok_key_id = key_row.id if key_row is not None else None

    doc_ids = _doc_ids_from_json(chat.document_ids)
    doc_collections = []
    if doc_ids:
        docs = db.query(Document).filter(
            Document.id.in_(doc_ids),
            Document.user_id == current_user.id,
            Document.status == "ready",
        ).all()
        doc_collections = [d.collection_name for d in docs if d.collection_name]

    kb_collection = None
    if chat.knowledge_base_id:
        kb = db.query(KnowledgeBase).filter(
            KnowledgeBase.id == chat.knowledge_base_id,
            KnowledgeBase.user_id == current_user.id,
        ).first()
        if kb:
            kb_collection = kb.collection_name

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

    notes_collection = f"notes_user_{current_user.id}"

    # Retrieve context chunks first (same as non-streaming)
    from ..core.rag_engine import (
        retrieve_multi, retrieve, retrieve_from_text,
        _build_prompt, _get_openai_client,
    )
    from ..core.config import AVAILABLE_MODELS as _MODELS

    # Determine context type and get chunks
    chunks = []
    context_type = "none"
    prompt_text = None

    if body.screenshot_text:
        chunks = retrieve_from_text(body.screenshot_text, body.question, top_k=body.top_k)
        extra = f"[Screenshot content]\n{body.screenshot_text[:800]}"
        prompt_text = _build_prompt(body.question, chunks, extra_context=extra)
        context_type = "screenshot"
    elif doc_collections:
        chunks = retrieve_multi(doc_collections, body.question, top_k=body.top_k)
        if chunks:
            prompt_text = _build_prompt(body.question, chunks)
            context_type = "document"
    elif kb_collection:
        chunks = retrieve(kb_collection, body.question, top_k=body.top_k)
        if chunks:
            prompt_text = _build_prompt(body.question, chunks)
            context_type = "knowledge_base"
    elif ref_summary:
        extra = f"[Reference chat context]\n{ref_summary}"
        prompt_text = _build_prompt(body.question, [], extra_context=extra)
        context_type = "reference_chat"
    else:
        chunks = retrieve(notes_collection, body.question, top_k=body.top_k)
        if chunks:
            prompt_text = _build_prompt(body.question, chunks)
            context_type = "notes"

    if not prompt_text:
        # No context — guard response
        guard = "Please upload a document or select a knowledge base to start chatting."

        def _guard_stream():
            yield f"data: {json.dumps({'token': guard, 'done': False})}\n\n"
            yield f"data: {json.dumps({'token': '', 'done': True, 'context_type': 'none'})}\n\n"

        return StreamingResponse(_guard_stream(), media_type="text/event-stream")

    # Persist user message immediately
    if chat.title == "New Chat":
        chat.title = body.question[:60]
    chat.updated_at = datetime.now(timezone.utc)
    user_msg = Message(chat_id=chat.id, role="user", content=body.question)
    db.add(user_msg)
    db.commit()

    # Serialize sources for later DB save
    sources = []
    for chunk in chunks:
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

    chat_id = chat.id
    model_used = byok_creds.model if byok_creds is not None else (body.model_id or settings.LLM_MODEL)
    user_id = current_user.id

    # Resolve which provider/client to use for streaming
    _requested_info = next((m for m in _MODELS if m.model_id == model_used), None)
    _use_local = _requested_info is not None and _requested_info.provider == "local"

    def _event_stream():
        from ..db.database import SessionLocal
        from ..core.rag_engine import _get_local_client
        full_text = []

        # ── BYOK path: route through the provider manager, not local/OpenRouter ──
        if byok_creds is not None:
            usage_dict = {}
            try:
                for event in call_llm_stream([{"role": "user", "content": prompt_text}], byok_creds):
                    if event["type"] == "token":
                        full_text.append(event["text"])
                        yield f"data: {json.dumps({'token': event['text'], 'done': False})}\n\n"
                    elif event["type"] == "done":
                        usage_dict = event.get("usage") or {}
            except ProviderError as e:
                yield f"data: {json.dumps({'error': str(e), 'done': True})}\n\n"
                return

            final_answer = "".join(full_text)
            db2 = SessionLocal()
            saved_msg_id = None
            try:
                bot_msg = Message(
                    chat_id=chat_id, role="assistant", content=final_answer,
                    metadata_json=json.dumps({
                        "context_type": context_type, "model_used": model_used, "sources": sources,
                    }),
                )
                db2.add(bot_msg)
                db2.commit()
                db2.refresh(bot_msg)
                saved_msg_id = bot_msg.id

                key_row2 = db2.query(UserAPIKey).filter(UserAPIKey.id == byok_key_id).first()
                if key_row2:
                    db2.add(APIUsageLog(
                        user_id=user_id, user_api_key_id=key_row2.id, provider=key_row2.provider,
                        model=model_used, chat_id=chat_id, message_id=saved_msg_id,
                        prompt_tokens=usage_dict.get("prompt_tokens"),
                        completion_tokens=usage_dict.get("completion_tokens"),
                    ))
                    key_row2.last_used_at = datetime.now(timezone.utc)
                    db2.commit()
            except Exception as e:
                log.error(f"Failed to save BYOK streamed message: {e}")
            finally:
                db2.close()

            yield f"data: {json.dumps({'token': '', 'done': True, 'context_type': context_type, 'model_used': model_used, 'sources': sources, 'message_id': saved_msg_id})}\n\n"
            return

        stream = None
        attempt_model = model_used

        if _use_local and settings.LOCAL_LLM_URL:
            # ── Local Ollama streaming ────────────────────────────────────────
            try:
                lc = _get_local_client()
                stream = lc.chat.completions.create(
                    model=model_used,
                    messages=[{"role": "user", "content": prompt_text}],
                    temperature=0.1,
                    max_tokens=1024,
                    stream=True,
                )
            except Exception as e:
                log.warning(f"Local stream failed ({model_used}): {e} — falling back to OpenRouter")
                attempt_model = "openai/gpt-oss-120b:free"

        if stream is None:
            # ── OpenRouter streaming (primary or fallback) ────────────────────
            oc = _get_openai_client()
            openrouter_candidates = (
                [model_used, "openai/gpt-oss-120b:free"]
                if not _use_local
                else ["openai/gpt-oss-120b:free"]
            )
            for candidate in openrouter_candidates:
                try:
                    stream = oc.chat.completions.create(
                        model=candidate,
                        messages=[{"role": "user", "content": prompt_text}],
                        temperature=0.1,
                        max_tokens=1024,
                        stream=True,
                        extra_headers={
                            "HTTP-Referer": "http://localhost:5173",
                            "X-Title": "DocRAG",
                        },
                    )
                    attempt_model = candidate
                    break
                except Exception as e:
                    err = str(e)
                    if "429" in err or "rate" in err.lower() or "404" in err:
                        continue
                    yield f"data: {json.dumps({'error': str(e), 'done': True})}\n\n"
                    return

        if stream is None:
            msg = "All models are currently unavailable. Please try again shortly."
            yield f"data: {json.dumps({'token': msg, 'done': False})}\n\n"
            yield f"data: {json.dumps({'token': '', 'done': True, 'context_type': context_type})}\n\n"
            return

        try:
            for chunk_delta in stream:
                token = chunk_delta.choices[0].delta.content or ""
                if token:
                    full_text.append(token)
                    yield f"data: {json.dumps({'token': token, 'done': False})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e), 'done': True})}\n\n"
            return

        final_answer = "".join(full_text)

        # Persist assistant message BEFORE sending done event so we have the real DB id
        db2 = SessionLocal()
        saved_msg_id = None
        try:
            bot_msg = Message(
                chat_id=chat_id,
                role="assistant",
                content=final_answer,
                metadata_json=json.dumps({
                    "context_type": context_type,
                    "model_used": attempt_model,
                    "sources": sources,
                }),
            )
            db2.add(bot_msg)
            db2.commit()
            db2.refresh(bot_msg)
            saved_msg_id = bot_msg.id
        except Exception as e:
            log.error(f"Failed to save streamed message: {e}")
        finally:
            db2.close()

        # Done event with metadata including real message_id for frontend feedback
        yield f"data: {json.dumps({'token': '', 'done': True, 'context_type': context_type, 'model_used': attempt_model, 'sources': sources, 'message_id': saved_msg_id})}\n\n"

    return StreamingResponse(_event_stream(), media_type="text/event-stream")


# ─── Compare: stream two models side by side ──────────────────────────────────

class CompareRequest(BaseModel):
    chat_id: int
    question: str
    model_a: str
    model_b: str
    top_k: int = 6
    screenshot_text: Optional[str] = None


@router.post("/message/compare")
async def compare_message(
    body: CompareRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    SSE endpoint — streams model_a and model_b in parallel using threads + a
    shared queue so the async generator can drain without blocking the event loop.
    Each SSE event: {"slot":"A"|"B", "token":"...", "done":false|true, "model_used":"..."}
    """
    import asyncio
    import threading
    import queue as _queue

    chat = _get_chat_or_404(body.chat_id, current_user.id, db)

    doc_ids = _doc_ids_from_json(chat.document_ids)
    doc_collections = []
    if doc_ids:
        docs = db.query(Document).filter(
            Document.id.in_(doc_ids),
            Document.user_id == current_user.id,
            Document.status == "ready",
        ).all()
        doc_collections = [d.collection_name for d in docs if d.collection_name]

    kb_collection = None
    if chat.knowledge_base_id:
        kb = db.query(KnowledgeBase).filter(
            KnowledgeBase.id == chat.knowledge_base_id,
            KnowledgeBase.user_id == current_user.id,
        ).first()
        if kb:
            kb_collection = kb.collection_name

    from ..core.rag_engine import (
        retrieve_multi, retrieve, retrieve_from_text,
        _build_prompt, _get_openai_client, _get_local_client,
    )
    from ..core.config import AVAILABLE_MODELS as _MODELS

    chunks = []
    context_type = "none"
    prompt_text = None

    if body.screenshot_text:
        chunks = retrieve_from_text(body.screenshot_text, body.question, top_k=body.top_k)
        prompt_text = _build_prompt(body.question, chunks, extra_context=f"[Screenshot]\n{body.screenshot_text[:800]}")
        context_type = "screenshot"
    elif doc_collections:
        chunks = retrieve_multi(doc_collections, body.question, top_k=body.top_k)
        if chunks:
            prompt_text = _build_prompt(body.question, chunks)
            context_type = "document"
    elif kb_collection:
        chunks = retrieve(kb_collection, body.question, top_k=body.top_k)
        if chunks:
            prompt_text = _build_prompt(body.question, chunks)
            context_type = "knowledge_base"
    else:
        notes_col = f"notes_user_{current_user.id}"
        chunks = retrieve(notes_col, body.question, top_k=body.top_k)
        if chunks:
            prompt_text = _build_prompt(body.question, chunks)
            context_type = "notes"

    _SENTINEL = object()

    if not prompt_text:
        async def _guard():
            msg = "Please upload a document or select a knowledge base to start chatting."
            for slot, model in [("A", body.model_a), ("B", body.model_b)]:
                yield f"data: {json.dumps({'slot': slot, 'token': msg, 'done': False})}\n\n"
                yield f"data: {json.dumps({'slot': slot, 'token': '', 'done': True, 'model_used': model})}\n\n"
        return StreamingResponse(_guard(), media_type="text/event-stream")

    # Persist user message
    if chat.title == "New Chat":
        chat.title = body.question[:60]
    chat.updated_at = datetime.now(timezone.utc)
    db.add(Message(chat_id=chat.id, role="user", content=body.question))
    db.commit()

    chat_id = chat.id

    def _stream_one(slot: str, model_id: str, q: "_queue.Queue"):
        """Run in a thread — pushes JSON strings into q; sentinel marks done."""
        info = next((m for m in _MODELS if m.model_id == model_id), None)
        use_local = info is not None and info.provider == "local"
        stream = None
        used = model_id

        if use_local and settings.LOCAL_LLM_URL:
            try:
                lc = _get_local_client()
                stream = lc.chat.completions.create(
                    model=model_id,
                    messages=[{"role": "user", "content": prompt_text}],
                    temperature=0.1, max_tokens=1024, stream=True,
                )
            except Exception:
                pass

        if stream is None:
            oc = _get_openai_client()
            candidates = ([model_id, "openai/gpt-oss-120b:free"] if not use_local
                          else ["openai/gpt-oss-120b:free"])
            for candidate in candidates:
                try:
                    stream = oc.chat.completions.create(
                        model=candidate,
                        messages=[{"role": "user", "content": prompt_text}],
                        temperature=0.1, max_tokens=1024, stream=True,
                        extra_headers={"HTTP-Referer": "http://localhost:5173", "X-Title": "DocRAG"},
                    )
                    used = candidate
                    break
                except Exception:
                    continue

        full: list[str] = []
        if stream is None:
            q.put(json.dumps({"slot": slot, "token": "[Model unavailable]", "done": False}))
        else:
            try:
                for chunk in stream:
                    token = chunk.choices[0].delta.content or ""
                    if token:
                        full.append(token)
                        q.put(json.dumps({"slot": slot, "token": token, "done": False}))
            except Exception as e:
                q.put(json.dumps({"slot": slot, "token": f"[Error: {e}]", "done": False}))

        q.put(json.dumps({"slot": slot, "token": "", "done": True, "model_used": used}))
        q.put((slot, "".join(full), used))  # final tuple for DB save
        q.put(_SENTINEL)

    async def _event_stream():
        from ..db.database import SessionLocal
        loop = asyncio.get_event_loop()
        q: "_queue.Queue" = _queue.Queue()

        # Launch both model threads
        threading.Thread(target=_stream_one, args=("A", body.model_a, q), daemon=True).start()
        threading.Thread(target=_stream_one, args=("B", body.model_b, q), daemon=True).start()

        sentinels = 0
        saved: list[tuple] = []

        while sentinels < 2:
            try:
                item = await loop.run_in_executor(None, lambda: q.get(timeout=30))
            except _queue.Empty:
                break

            if item is _SENTINEL:
                sentinels += 1
                continue
            if isinstance(item, tuple):
                # (slot, full_text, model_used) — save to DB later
                saved.append(item)
                continue
            # It's a JSON string event
            yield f"data: {item}\n\n"

        # Persist both responses
        db2 = SessionLocal()
        try:
            for slot, full_text, used in saved:
                db2.add(Message(
                    chat_id=chat_id,
                    role="assistant",
                    content=full_text,
                    metadata_json=json.dumps({"context_type": context_type, "model_used": used, "compare": True}),
                ))
            db2.commit()
        except Exception as e:
            log.error(f"Failed to save compare messages: {e}")
        finally:
            db2.close()

    return StreamingResponse(_event_stream(), media_type="text/event-stream")


# ─── Create chat pre-linked to a document ────────────────────────────────────

class CreateChatFromDocRequest(BaseModel):
    document_id: int


@router.post("/create-from-document")
def create_chat_from_document(
    body: CreateChatFromDocRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create a new chat session pre-loaded with a specific document.
    Automatically attaches the document's knowledge base if one exists.
    """
    doc = db.query(Document).filter(
        Document.id == body.document_id,
        Document.user_id == current_user.id,
        Document.status == "ready",
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found or not ready")

    # Auto-attach KB if one exists for this document
    kb_id = None
    kb_name = None
    from ..db.database import KnowledgeBaseDocument
    link = db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.document_id == body.document_id,
    ).first()
    if link:
        kb = db.query(KnowledgeBase).filter(
            KnowledgeBase.id == link.knowledge_base_id,
            KnowledgeBase.user_id == current_user.id,
        ).first()
        if kb:
            kb_id = kb.id
            kb_name = kb.name

    from pathlib import Path as _Path
    doc_stem = _Path(doc.original_name).stem[:60]
    chat = Chat(
        user_id=current_user.id,
        title=doc_stem,
        document_ids=json.dumps([doc.id]),
        knowledge_base_id=kb_id,
        reference_chat_id=None,
    )
    db.add(chat)
    db.commit()
    db.refresh(chat)

    return {
        "chat_id": chat.id,
        "title": chat.title,
        "document_ids": [doc.id],
        "document_name": doc.original_name,
        "knowledge_base_id": kb_id,
        "knowledge_base_name": kb_name,
    }


# ─── Message feedback (like / dislike) ───────────────────────────────────────

class FeedbackRequest(BaseModel):
    message_id: int
    vote: str               # "up" | "down" | "remove"
    model_used: Optional[str] = None
    source: str = "new"     # "new" (messages table) | "old" (chat_messages table)


@router.post("/feedback")
def submit_feedback(
    body: FeedbackRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Save or update a like/dislike on an assistant message."""
    if body.vote not in ("up", "down", "remove"):
        raise HTTPException(status_code=400, detail="vote must be 'up', 'down', or 'remove'")

    existing = db.query(MessageFeedback).filter(
        MessageFeedback.message_id == body.message_id,
        MessageFeedback.source == body.source,
        MessageFeedback.user_id == current_user.id,
    ).first()

    if body.vote == "remove":
        if existing:
            db.delete(existing)
            db.commit()
        return {"status": "removed"}

    if existing:
        existing.vote = body.vote
        existing.created_at = datetime.now(timezone.utc)
        if body.model_used:
            existing.model_used = body.model_used
    else:
        # Try to resolve model_used from the message if not provided
        model_used = body.model_used
        if not model_used and body.source == "new":
            msg = db.query(Message).filter(Message.id == body.message_id).first()
            if msg and msg.metadata_json:
                try:
                    model_used = json.loads(msg.metadata_json).get("model_used", "")
                except Exception:
                    pass
        elif not model_used and body.source == "old":
            msg = db.query(ChatMessage).filter(ChatMessage.id == body.message_id).first()
            if msg and msg.sources:
                try:
                    model_used = json.loads(msg.sources).get("model_used", "")
                except Exception:
                    pass

        db.add(MessageFeedback(
            message_id=body.message_id,
            source=body.source,
            user_id=current_user.id,
            vote=body.vote,
            model_used=model_used or "unknown",
        ))

    db.commit()
    return {"status": "saved", "vote": body.vote}


@router.get("/feedback/{message_id}")
def get_feedback(
    message_id: int,
    source: str = "new",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return the current user's vote on a specific message."""
    row = db.query(MessageFeedback).filter(
        MessageFeedback.message_id == message_id,
        MessageFeedback.source == source,
        MessageFeedback.user_id == current_user.id,
    ).first()
    return {"vote": row.vote if row else None}


