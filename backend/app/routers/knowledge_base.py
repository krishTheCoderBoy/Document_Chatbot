"""
Knowledge Base endpoints — create KBs from documents, list, add/remove docs.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.rag_engine import ingest_into_kb_collection
from ..db.database import (
    Document, KnowledgeBase, KnowledgeBaseDocument, User, get_db,
)

log = logging.getLogger(__name__)
router = APIRouter(prefix="/knowledge-base", tags=["knowledge-base"])


def _serialize_kb(kb: KnowledgeBase, doc_count: int = 0) -> dict:
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description or "",
        "total_chunks": kb.total_chunks,
        "doc_count": doc_count,
        "created_at": kb.created_at.isoformat(),
    }


# ─── Create KB from documents ─────────────────────────────────────────────────

class CreateKBRequest(BaseModel):
    name: str
    description: Optional[str] = None
    document_ids: List[int]  # Documents to seed the KB with


@router.post("/create-from-document")
def create_from_document(
    body: CreateKBRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create a new knowledge base from one or more ready documents.
    All document chunks are copied into a shared KB ChromaDB collection.
    """
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Knowledge base name cannot be empty")

    # Verify all docs belong to user and are ready
    docs = db.query(Document).filter(
        Document.id.in_(body.document_ids),
        Document.user_id == current_user.id,
    ).all()

    not_ready = [d.original_name for d in docs if d.status != "ready"]
    if not_ready:
        raise HTTPException(
            status_code=400,
            detail=f"Documents not ready yet: {', '.join(not_ready)}",
        )

    kb_collection = f"kb_{current_user.id}_{uuid.uuid4().hex}"
    kb = KnowledgeBase(
        user_id=current_user.id,
        name=body.name.strip(),
        description=body.description,
        collection_name=kb_collection,
        total_chunks=0,
    )
    db.add(kb)
    db.commit()
    db.refresh(kb)

    # Link documents
    for doc in docs:
        link = KnowledgeBaseDocument(knowledge_base_id=kb.id, document_id=doc.id)
        db.add(link)
    db.commit()

    # Background: copy chunks into KB collection
    background_tasks.add_task(
        _build_kb_collection,
        kb.id,
        [(d.collection_name, d.original_name) for d in docs],
        kb_collection,
    )

    return {
        "id": kb.id,
        "name": kb.name,
        "collection_name": kb_collection,
        "status": "building",
        "document_count": len(docs),
    }


def _build_kb_collection(kb_id: int, doc_info: list, kb_collection: str):
    """Background task: copy all document chunks into the KB collection."""
    from ..db.database import SessionLocal
    db = SessionLocal()
    try:
        total = 0
        for doc_collection, doc_name in doc_info:
            count = ingest_into_kb_collection(kb_collection, doc_collection, doc_name)
            total += count

        kb = db.query(KnowledgeBase).filter(KnowledgeBase.id == kb_id).first()
        if kb:
            kb.total_chunks = total
            db.commit()
        log.info(f"KB {kb_id} built with {total} chunks")
    except Exception as e:
        log.error(f"KB build failed for kb_id={kb_id}: {e}")
    finally:
        db.close()


# ─── List KBs ─────────────────────────────────────────────────────────────────

@router.get("/list")
def list_knowledge_bases(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    kbs = (
        db.query(KnowledgeBase)
        .filter(KnowledgeBase.user_id == current_user.id)
        .order_by(KnowledgeBase.created_at.desc())
        .all()
    )
    result = []
    for kb in kbs:
        doc_count = db.query(KnowledgeBaseDocument).filter(
            KnowledgeBaseDocument.knowledge_base_id == kb.id
        ).count()
        result.append(_serialize_kb(kb, doc_count))
    return {"knowledge_bases": result}


@router.get("/{kb_id}")
def get_knowledge_base(
    kb_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == kb_id,
        KnowledgeBase.user_id == current_user.id,
    ).first()
    if not kb:
        raise HTTPException(status_code=404, detail="Knowledge base not found")

    links = db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.knowledge_base_id == kb_id
    ).all()
    doc_ids = [l.document_id for l in links]
    docs = db.query(Document).filter(Document.id.in_(doc_ids)).all() if doc_ids else []

    return {
        **_serialize_kb(kb, len(docs)),
        "documents": [{"id": d.id, "name": d.original_name, "status": d.status} for d in docs],
    }


@router.delete("/{kb_id}")
def delete_knowledge_base(
    kb_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == kb_id,
        KnowledgeBase.user_id == current_user.id,
    ).first()
    if not kb:
        raise HTTPException(status_code=404, detail="Knowledge base not found")

    # Delete from ChromaDB
    try:
        from ..core.rag_engine import _get_chroma
        _get_chroma().delete_collection(kb.collection_name)
    except Exception:
        pass

    db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.knowledge_base_id == kb_id
    ).delete()
    db.delete(kb)
    db.commit()
    return {"message": "Knowledge base deleted"}


# ─── Add document to existing KB ─────────────────────────────────────────────

class AddDocRequest(BaseModel):
    document_id: int


@router.post("/{kb_id}/add-document")
def add_document_to_kb(
    kb_id: int,
    body: AddDocRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == kb_id,
        KnowledgeBase.user_id == current_user.id,
    ).first()
    if not kb:
        raise HTTPException(status_code=404, detail="Knowledge base not found")

    doc = db.query(Document).filter(
        Document.id == body.document_id,
        Document.user_id == current_user.id,
        Document.status == "ready",
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found or not ready")

    # Idempotent link
    existing = db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.knowledge_base_id == kb_id,
        KnowledgeBaseDocument.document_id == body.document_id,
    ).first()
    if not existing:
        db.add(KnowledgeBaseDocument(knowledge_base_id=kb_id, document_id=body.document_id))
        db.commit()
        background_tasks.add_task(
            _build_kb_collection,
            kb.id,
            [(doc.collection_name, doc.original_name)],
            kb.collection_name,
        )

    return {"message": "Document added to knowledge base", "kb_id": kb_id, "document_id": body.document_id}
