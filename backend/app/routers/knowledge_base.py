"""
Knowledge Base endpoints.

Key design rule: the KB's ChromaDB collection is a persistent, appendable index.
Adding a new document appends its vectors — it never rebuilds from scratch.
Active chats using knowledge_base_id always query the latest collection state,
so they automatically pick up any newly added documents without restarting.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.rag_engine import ingest_into_kb_collection
from ..db.database import (
    Document, KnowledgeBase, KnowledgeBaseDocument, User, get_db,
)

log = logging.getLogger(__name__)
router = APIRouter(prefix="/knowledge-base", tags=["knowledge-base"])


# ─── Serializers ──────────────────────────────────────────────────────────────

def _serialize_kb(kb: KnowledgeBase, docs: list | None = None) -> dict:
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description or "",
        "total_chunks": kb.total_chunks,
        "doc_count": len(docs) if docs is not None else 0,
        "created_at": kb.created_at.isoformat(),
        "updated_at": kb.updated_at.isoformat() if kb.updated_at else kb.created_at.isoformat(),
        "documents": [
            {"id": d.id, "name": d.original_name, "status": d.status}
            for d in (docs or [])
        ],
    }


def _get_kb_with_docs(kb_id: int, user_id: int, db: Session):
    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == kb_id,
        KnowledgeBase.user_id == user_id,
    ).first()
    if not kb:
        raise HTTPException(status_code=404, detail="Knowledge base not found")
    links = db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.knowledge_base_id == kb_id,
    ).all()
    doc_ids = [l.document_id for l in links]
    docs = db.query(Document).filter(Document.id.in_(doc_ids)).all() if doc_ids else []
    return kb, docs


# ─── Background: append chunks into an existing KB collection ─────────────────

def _append_to_kb(kb_id: int, doc_info: list[tuple[str, str]], kb_collection: str):
    """
    Append vectors from new documents into the KB collection.
    Never wipes the existing collection — pure append.
    """
    from ..db.database import SessionLocal
    db = SessionLocal()
    try:
        added = 0
        for doc_collection, doc_name in doc_info:
            count = ingest_into_kb_collection(kb_collection, doc_collection, doc_name)
            added += count

        kb = db.query(KnowledgeBase).filter(KnowledgeBase.id == kb_id).first()
        if kb:
            kb.total_chunks = (kb.total_chunks or 0) + added
            kb.updated_at = datetime.now(timezone.utc)
            db.commit()
        log.info(f"KB {kb_id}: appended {added} chunks (new docs: {[n for _, n in doc_info]})")
    except Exception as e:
        log.error(f"KB append failed for kb_id={kb_id}: {e}")
    finally:
        db.close()


# ─── Create KB ────────────────────────────────────────────────────────────────

class CreateKBRequest(BaseModel):
    name: str
    description: Optional[str] = None
    document_ids: List[int]


@router.post("/create-from-document")
def create_from_document(
    body: CreateKBRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Create a new KB seeded with one or more ready documents.
    One document can only be the seed of one KB — enforce this for single-doc creation.
    """
    if not body.name.strip():
        raise HTTPException(status_code=400, detail="Knowledge base name cannot be empty")
    if not body.document_ids:
        raise HTTPException(status_code=400, detail="At least one document is required")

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

    # One KB per document rule (only when creating from a single doc)
    if len(body.document_ids) == 1:
        existing_link = db.query(KnowledgeBaseDocument).filter(
            KnowledgeBaseDocument.document_id == body.document_ids[0],
        ).first()
        if existing_link:
            existing_kb = db.query(KnowledgeBase).filter(
                KnowledgeBase.id == existing_link.knowledge_base_id,
                KnowledgeBase.user_id == current_user.id,
            ).first()
            if existing_kb:
                raise HTTPException(
                    status_code=409,
                    detail=f"A knowledge base already exists for this document: '{existing_kb.name}'",
                )

    kb_collection = f"kb_{current_user.id}_{uuid.uuid4().hex}"
    now = datetime.now(timezone.utc)
    kb = KnowledgeBase(
        user_id=current_user.id,
        name=body.name.strip(),
        description=body.description,
        collection_name=kb_collection,
        total_chunks=0,
        created_at=now,
        updated_at=now,
    )
    db.add(kb)
    db.commit()
    db.refresh(kb)

    for doc in docs:
        db.add(KnowledgeBaseDocument(knowledge_base_id=kb.id, document_id=doc.id))
    db.commit()

    background_tasks.add_task(
        _append_to_kb,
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


# ─── Check if a document already has a KB ────────────────────────────────────

@router.get("/for-document/{document_id}")
def get_kb_for_document(
    document_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return the KB linked to this document as its seed, or null if none exists."""
    link = db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.document_id == document_id,
    ).first()
    if not link:
        return {"kb": None}
    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == link.knowledge_base_id,
        KnowledgeBase.user_id == current_user.id,
    ).first()
    if not kb:
        return {"kb": None}
    return {"kb": {"id": kb.id, "name": kb.name, "total_chunks": kb.total_chunks}}


# ─── List all KBs (with document details) ────────────────────────────────────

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
        links = db.query(KnowledgeBaseDocument).filter(
            KnowledgeBaseDocument.knowledge_base_id == kb.id,
        ).all()
        doc_ids = [l.document_id for l in links]
        docs = db.query(Document).filter(Document.id.in_(doc_ids)).all() if doc_ids else []
        result.append(_serialize_kb(kb, docs))
    return {"knowledge_bases": result}


# ─── Get single KB ────────────────────────────────────────────────────────────

@router.get("/{kb_id}")
def get_knowledge_base(
    kb_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    kb, docs = _get_kb_with_docs(kb_id, current_user.id, db)
    return _serialize_kb(kb, docs)


# ─── Update KB: upload a new document and append it ──────────────────────────

@router.post("/{kb_id}/upload")
async def upload_document_to_kb(
    kb_id: int,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Upload a new document and immediately append its vectors to the KB.
    This does NOT rebuild the KB — it only appends new chunks.
    Active chats using this KB will automatically query the updated index.
    """
    from pathlib import Path
    import shutil
    from ..core.config import settings

    kb = db.query(KnowledgeBase).filter(
        KnowledgeBase.id == kb_id,
        KnowledgeBase.user_id == current_user.id,
    ).first()
    if not kb:
        raise HTTPException(status_code=404, detail="Knowledge base not found")

    # Save file
    upload_dir = Path(settings.UPLOAD_DIR)
    upload_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex}_{file.filename}"
    dest = upload_dir / safe_name

    with dest.open("wb") as f:
        shutil.copyfileobj(file.file, f)

    ext = Path(file.filename).suffix.lower()
    doc = Document(
        user_id=current_user.id,
        filename=safe_name,
        original_name=file.filename,
        file_format=ext,
        status="processing",
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)

    # Link to KB immediately so the relationship is visible
    db.add(KnowledgeBaseDocument(knowledge_base_id=kb_id, document_id=doc.id))
    db.commit()

    # Background: extract → embed → append into KB collection
    background_tasks.add_task(
        _process_and_append_to_kb,
        doc.id,
        str(dest),
        kb.id,
        kb.collection_name,
    )

    return {
        "message": "Document upload started — will be appended to KB when ready",
        "document_id": doc.id,
        "document_name": file.filename,
        "kb_id": kb_id,
    }


def _process_and_append_to_kb(doc_id: int, file_path: str, kb_id: int, kb_collection: str):
    """Extract, chunk, embed a new document and append its vectors into an existing KB."""
    from pathlib import Path as _Path
    from ..db.database import SessionLocal
    from ..core.rag_engine import ingest_extraction_result, ingest_into_kb_collection
    from ..routers.documents import _safe_collection_name
    import uuid as _uuid

    db = SessionLocal()
    try:
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            return

        from ..extraction import extract_document
        result = extract_document(_Path(file_path))

        doc_collection = _safe_collection_name(doc_id, doc.original_name)
        chunk_count = ingest_extraction_result(doc_collection, result)

        doc.collection_name = doc_collection
        doc.total_chunks = chunk_count
        doc.file_format = result.get("format", "")
        doc.status = "ready"
        db.commit()

        # Append into KB — pure append, does not wipe existing vectors
        appended = ingest_into_kb_collection(kb_collection, doc_collection, doc.original_name)

        kb = db.query(KnowledgeBase).filter(KnowledgeBase.id == kb_id).first()
        if kb:
            kb.total_chunks = (kb.total_chunks or 0) + appended
            kb.updated_at = datetime.now(timezone.utc)
            db.commit()

        log.info(f"KB {kb_id}: appended {appended} chunks from doc {doc_id} ({doc.original_name})")
    except Exception as e:
        log.error(f"KB upload processing failed doc={doc_id} kb={kb_id}: {e}")
        try:
            d = db.query(Document).filter(Document.id == doc_id).first()
            if d:
                d.status = "error"
                d.error_msg = str(e)[:500]
                db.commit()
        except Exception:
            pass
    finally:
        db.close()


# ─── Update KB: add a ready document that already exists in the system ────────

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
    """
    Append an already-processed document into an existing KB.
    Pure append — does not rebuild or wipe the existing index.
    """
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

    # Idempotent — skip if already linked
    existing = db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.knowledge_base_id == kb_id,
        KnowledgeBaseDocument.document_id == body.document_id,
    ).first()
    if existing:
        return {"message": "Document already in knowledge base", "kb_id": kb_id, "document_id": body.document_id}

    db.add(KnowledgeBaseDocument(knowledge_base_id=kb_id, document_id=body.document_id))
    db.commit()

    background_tasks.add_task(
        _append_to_kb,
        kb.id,
        [(doc.collection_name, doc.original_name)],
        kb.collection_name,
    )

    return {"message": "Document queued for KB append", "kb_id": kb_id, "document_id": body.document_id}


# ─── Delete KB ────────────────────────────────────────────────────────────────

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

    try:
        from ..core.rag_engine import _get_chroma
        _get_chroma().delete_collection(kb.collection_name)
    except Exception:
        pass

    db.query(KnowledgeBaseDocument).filter(
        KnowledgeBaseDocument.knowledge_base_id == kb_id,
    ).delete()
    db.delete(kb)
    db.commit()
    return {"message": "Knowledge base deleted"}
