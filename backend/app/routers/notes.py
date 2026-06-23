"""
Notes endpoints — save AI answers as notes, list, search, chat from notes.
"""
from __future__ import annotations

import json
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.rag_engine import ingest_note, retrieve, chat_with_context
from ..core.config import settings
from ..db.database import Note, User, get_db

log = logging.getLogger(__name__)
router = APIRouter(prefix="/notes", tags=["notes"])


def _notes_collection(user_id: int) -> str:
    return f"notes_user_{user_id}"


def _serialize_note(n: Note) -> dict:
    return {
        "id": n.id,
        "title": n.title,
        "content": n.content,
        "source_chat_id": n.source_chat_id,
        "source_message_id": n.source_message_id,
        "created_at": n.created_at.isoformat(),
    }


# ─── Create note ──────────────────────────────────────────────────────────────

class CreateNoteRequest(BaseModel):
    title: str
    content: str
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

    note = Note(
        user_id=current_user.id,
        title=body.title.strip() or "Untitled Note",
        content=body.content.strip(),
        source_chat_id=body.source_chat_id,
        source_message_id=body.source_message_id,
    )
    db.add(note)
    db.commit()
    db.refresh(note)

    # Index in ChromaDB for semantic search
    try:
        ingest_note(
            _notes_collection(current_user.id),
            note.id,
            note.title,
            note.content,
        )
    except Exception as e:
        log.warning(f"Note indexing failed for note {note.id}: {e}")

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
    note = db.query(Note).filter(
        Note.id == note_id,
        Note.user_id == current_user.id,
    ).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    return _serialize_note(note)


@router.delete("/{note_id}")
def delete_note(
    note_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    note = db.query(Note).filter(
        Note.id == note_id,
        Note.user_id == current_user.id,
    ).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    # Remove from ChromaDB
    try:
        from ..core.rag_engine import _get_chroma
        col_name = _notes_collection(current_user.id)
        col = _get_chroma().get_collection(col_name)
        existing = col.get(where={"note_id": note_id})
        if existing.get("ids"):
            col.delete(ids=existing["ids"])
    except Exception:
        pass

    db.delete(note)
    db.commit()
    return {"message": "Note deleted"}


# ─── Update note ──────────────────────────────────────────────────────────────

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
    note = db.query(Note).filter(
        Note.id == note_id,
        Note.user_id == current_user.id,
    ).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")

    if body.title is not None:
        note.title = body.title.strip() or note.title
    if body.content is not None:
        note.content = body.content.strip() or note.content

    db.commit()
    db.refresh(note)

    # Re-index updated content
    try:
        ingest_note(_notes_collection(current_user.id), note.id, note.title, note.content)
    except Exception:
        pass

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
    seen_note_ids = set()
    for c in chunks:
        note_id = c["metadata"].get("note_id")
        if note_id and note_id not in seen_note_ids:
            seen_note_ids.add(note_id)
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
    """Answer a question using the user's saved notes as context."""
    if not settings.OPENROUTER_API_KEY:
        raise HTTPException(status_code=400, detail="No OPENROUTER_API_KEY configured")

    answer, source_chunks, context_type = chat_with_context(
        question=body.question,
        notes_collection=_notes_collection(current_user.id),
        top_k=body.top_k,
        model=body.model_id,
    )

    sources = []
    seen_note_ids = set()
    for c in source_chunks:
        note_id = c["metadata"].get("note_id")
        note_title = c["metadata"].get("title", "Note")
        if note_id not in seen_note_ids:
            seen_note_ids.add(note_id)
            sources.append({
                "note_id": note_id,
                "title": note_title,
                "excerpt": c["text"][:300],
                "score": c["score"],
            })

    return {
        "answer": answer,
        "sources": sources,
        "context_type": context_type,
    }
