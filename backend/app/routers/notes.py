"""
Notes endpoints — create, list, search, chat, and generate notes with AI.
source_type: AI_GENERATED | USER_CREATED | FROM_EXISTING_NOTES
"""
from __future__ import annotations

import json
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.rag_engine import ingest_note, retrieve, chat_with_context, _call_with_fallback, _build_prompt
from ..core.config import settings
from ..db.database import Note, User, get_db

log = logging.getLogger(__name__)
router = APIRouter(prefix="/notes", tags=["notes"])

SOURCE_TYPES = {"AI_GENERATED", "USER_CREATED", "FROM_EXISTING_NOTES"}


def _notes_collection(user_id: int) -> str:
    return f"notes_user_{user_id}"


def _serialize_note(n: Note) -> dict:
    return {
        "id": n.id,
        "title": n.title,
        "content": n.content,
        "source_type": n.source_type,
        "source_chat_id": n.source_chat_id,
        "source_message_id": n.source_message_id,
        "source_note_ids": json.loads(n.source_note_ids or "[]"),
        "created_at": n.created_at.isoformat(),
    }


def _index_note(user_id: int, note: Note):
    try:
        ingest_note(_notes_collection(user_id), note.id, note.title, note.content)
    except Exception as e:
        log.warning(f"Note indexing failed for note {note.id}: {e}")


# ─── Create note (USER_CREATED) ───────────────────────────────────────────────

class CreateNoteRequest(BaseModel):
    title: str
    content: str
    source_type: str = "USER_CREATED"
    source_chat_id: Optional[int] = None
    source_message_id: Optional[int] = None


@router.post("/create")
def create_note(
    body: CreateNoteRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not body.content.strip():
        raise HTTPException(status_code=400, detail="Note content cannot be empty")
    src_type = body.source_type if body.source_type in SOURCE_TYPES else "USER_CREATED"

    note = Note(
        user_id=current_user.id,
        title=body.title.strip() or "Untitled Note",
        content=body.content.strip(),
        source_type=src_type,
        source_chat_id=body.source_chat_id,
        source_message_id=body.source_message_id,
        source_note_ids="[]",
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    _index_note(current_user.id, note)
    return _serialize_note(note)


# ─── AI Generate note ─────────────────────────────────────────────────────────

class GenerateNoteRequest(BaseModel):
    prompt: str          # What the note should be about
    title: Optional[str] = None
    model_id: Optional[str] = None


@router.post("/generate")
def generate_note(
    body: GenerateNoteRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Ask the LLM to write a note on a given topic. source_type = AI_GENERATED."""
    if not settings.OPENROUTER_API_KEY:
        raise HTTPException(status_code=400, detail="No OPENROUTER_API_KEY configured")
    if not body.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt cannot be empty")

    sys_prompt = (
        f"Write a clear, structured note on the following topic. "
        f"Use markdown headings and bullet points where appropriate.\n\n"
        f"TOPIC: {body.prompt.strip()}\n\nNOTE:"
    )
    answer, model_used = _call_with_fallback(sys_prompt, body.model_id or settings.LLM_MODEL)

    title = body.title or body.prompt[:60]
    note = Note(
        user_id=current_user.id,
        title=title,
        content=answer,
        source_type="AI_GENERATED",
        source_note_ids="[]",
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    _index_note(current_user.id, note)
    return _serialize_note(note)


# ─── Create note from existing notes ─────────────────────────────────────────

class FromNotesRequest(BaseModel):
    source_note_ids: List[int]
    prompt: str          # What to synthesize / what the new note should say
    title: Optional[str] = None
    model_id: Optional[str] = None


@router.post("/create-from-notes")
def create_from_notes(
    body: FromNotesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Combine selected existing notes as context and ask the LLM to write a new note.
    source_type = FROM_EXISTING_NOTES.
    """
    if not settings.OPENROUTER_API_KEY:
        raise HTTPException(status_code=400, detail="No OPENROUTER_API_KEY configured")
    if not body.source_note_ids:
        raise HTTPException(status_code=400, detail="No source notes selected")

    source_notes = db.query(Note).filter(
        Note.id.in_(body.source_note_ids),
        Note.user_id == current_user.id,
    ).all()
    if not source_notes:
        raise HTTPException(status_code=404, detail="None of the selected notes found")

    # Build context from selected notes
    context_parts = []
    for n in source_notes:
        context_parts.append(f"[Note: {n.title}]\n{n.content}")
    context_str = "\n\n---\n\n".join(context_parts)

    sys_prompt = (
        f"You are a note-writing assistant. Using the following existing notes as reference, "
        f"write a new well-structured note that addresses the request below.\n\n"
        f"EXISTING NOTES:\n{context_str}\n\n"
        f"REQUEST: {body.prompt.strip()}\n\n"
        f"NEW NOTE (use markdown headings and bullets):"
    )
    answer, model_used = _call_with_fallback(sys_prompt, body.model_id or settings.LLM_MODEL)

    title = body.title or body.prompt[:60]
    note = Note(
        user_id=current_user.id,
        title=title,
        content=answer,
        source_type="FROM_EXISTING_NOTES",
        source_note_ids=json.dumps(body.source_note_ids),
    )
    db.add(note)
    db.commit()
    db.refresh(note)
    _index_note(current_user.id, note)
    return _serialize_note(note)


# ─── List notes ───────────────────────────────────────────────────────────────

@router.get("/list")
def list_notes(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notes = (
        db.query(Note)
        .filter(Note.user_id == current_user.id)
        .order_by(Note.created_at.desc())
        .all()
    )
    return {"notes": [_serialize_note(n) for n in notes]}


@router.get("/{note_id}")
def get_note(
    note_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    note = db.query(Note).filter(Note.id == note_id, Note.user_id == current_user.id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    return _serialize_note(note)


@router.delete("/{note_id}")
def delete_note(
    note_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    note = db.query(Note).filter(Note.id == note_id, Note.user_id == current_user.id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    try:
        from ..core.rag_engine import _get_chroma
        col = _get_chroma().get_collection(_notes_collection(current_user.id))
        existing = col.get(where={"note_id": note_id})
        if existing.get("ids"):
            col.delete(ids=existing["ids"])
    except Exception:
        pass
    db.delete(note)
    db.commit()
    return {"message": "Note deleted"}


class UpdateNoteRequest(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None


@router.patch("/{note_id}")
def update_note(
    note_id: int,
    body: UpdateNoteRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    note = db.query(Note).filter(Note.id == note_id, Note.user_id == current_user.id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    if body.title is not None:
        note.title = body.title.strip() or note.title
    if body.content is not None:
        note.content = body.content.strip() or note.content
    db.commit()
    db.refresh(note)
    _index_note(current_user.id, note)
    return _serialize_note(note)


# ─── Search notes ─────────────────────────────────────────────────────────────

class SearchNotesRequest(BaseModel):
    query: str
    top_k: int = 8


@router.post("/search")
def search_notes(
    body: SearchNotesRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    chunks = retrieve(_notes_collection(current_user.id), body.query, top_k=body.top_k)
    results = []
    seen = set()
    for c in chunks:
        note_id = c["metadata"].get("note_id")
        if note_id and note_id not in seen:
            seen.add(note_id)
            note = db.query(Note).filter(Note.id == note_id).first()
            if note:
                results.append({
                    **_serialize_note(note),
                    "relevance_score": c["score"],
                    "matched_excerpt": c["text"][:300],
                })
    return {"results": results, "query": body.query}


# ─── Chat from notes ──────────────────────────────────────────────────────────

class NotesChatRequest(BaseModel):
    question: str
    top_k: int = 6
    model_id: Optional[str] = None


@router.post("/chat")
def chat_from_notes(
    body: NotesChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not settings.OPENROUTER_API_KEY:
        raise HTTPException(status_code=400, detail="No OPENROUTER_API_KEY configured")

    answer, source_chunks, context_type = chat_with_context(
        question=body.question,
        notes_collection=_notes_collection(current_user.id),
        top_k=body.top_k,
        model=body.model_id,
    )

    sources = []
    seen = set()
    for c in source_chunks:
        note_id = c["metadata"].get("note_id")
        if note_id not in seen:
            seen.add(note_id)
            sources.append({
                "note_id": note_id,
                "title": c["metadata"].get("title", "Note"),
                "excerpt": c["text"][:300],
                "score": c["score"],
            })

    return {"answer": answer, "sources": sources, "context_type": context_type}
