"""
Document upload, extraction, and ChromaDB ingestion endpoints.
"""
from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, BackgroundTasks
from sqlalchemy.orm import Session

from ..core.config import settings
from ..core.deps import get_current_user
from ..db.database import Document, get_db, User

router = APIRouter(prefix="/documents", tags=["documents"])

UPLOAD_DIR = Path(settings.UPLOAD_DIR)

ALLOWED_EXTENSIONS = {
    ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".xlsm",
    ".pptx", ".ppt", ".txt", ".md", ".log", ".csv", ".tsv",
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff",
    ".epub", ".odt", ".rtf",
}


def _safe_collection_name(doc_id: int, filename: str) -> str:
    stem = Path(filename).stem[:40].replace(" ", "_")
    return f"doc_{doc_id}_{stem}"


def _process_document(doc_id: int, file_path: Path, db_url: str):
    """Background task: extract → ingest into ChromaDB → update DB status."""
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from ..db.database import Document as DocModel, Base
    from ..core.rag_engine import ingest_extraction_result

    engine = create_engine(db_url, connect_args={"check_same_thread": False})
    Session_ = sessionmaker(bind=engine)
    db = Session_()

    doc = db.query(DocModel).filter(DocModel.id == doc_id).first()
    if not doc:
        db.close()
        return

    try:
        from ..extraction import extract_document

        result = extract_document(file_path)
        collection_name = _safe_collection_name(doc_id, doc.original_name)
        total_chunks = ingest_extraction_result(collection_name, result)

        doc.status = "ready"
        doc.collection_name = collection_name
        doc.total_chunks = total_chunks
        doc.file_format = result.get("format", "")
    except Exception as e:
        doc.status = "error"
        doc.error_msg = str(e)[:500]

    db.commit()
    db.close()


@router.post("/upload")
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    suffix = Path(file.filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {suffix}")

    unique_name = f"{uuid.uuid4().hex}{suffix}"
    dest = UPLOAD_DIR / unique_name
    with dest.open("wb") as f:
        shutil.copyfileobj(file.file, f)

    doc = Document(
        user_id=current_user.id,
        filename=unique_name,
        original_name=file.filename,
        status="processing",
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)

    background_tasks.add_task(
        _process_document, doc.id, dest, settings.DATABASE_URL
    )

    return {"id": doc.id, "original_name": doc.original_name, "status": doc.status}


@router.get("/")
def list_documents(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    docs = (
        db.query(Document)
        .filter(Document.user_id == current_user.id)
        .order_by(Document.created_at.desc())
        .all()
    )
    return [
        {
            "id": d.id,
            "original_name": d.original_name,
            "file_format": d.file_format,
            "total_chunks": d.total_chunks,
            "status": d.status,
            "error_msg": d.error_msg,
            "created_at": d.created_at.isoformat(),
        }
        for d in docs
    ]


@router.get("/{doc_id}")
def get_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.query(Document).filter(
        Document.id == doc_id, Document.user_id == current_user.id
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return {
        "id": doc.id,
        "original_name": doc.original_name,
        "file_format": doc.file_format,
        "total_chunks": doc.total_chunks,
        "collection_name": doc.collection_name,
        "status": doc.status,
        "error_msg": doc.error_msg,
        "created_at": doc.created_at.isoformat(),
    }


@router.delete("/{doc_id}")
def delete_document(
    doc_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = db.query(Document).filter(
        Document.id == doc_id, Document.user_id == current_user.id
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    # Remove from ChromaDB
    if doc.collection_name:
        try:
            from ..core.rag_engine import _get_chroma
            _get_chroma().delete_collection(doc.collection_name)
        except Exception:
            pass

    # Remove file from disk
    file_path = UPLOAD_DIR / doc.filename
    if file_path.exists():
        file_path.unlink()

    db.delete(doc)
    db.commit()
    return {"message": "Document deleted"}
