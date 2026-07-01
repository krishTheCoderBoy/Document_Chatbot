"""
RAG Engine — ChromaDB + sentence-transformers embeddings + LLM chat.
Supports multi-document, knowledge base, notes, screenshot, and reference chat contexts.
RAG priority: screenshot > uploaded docs > knowledge base > reference chat > notes > general LLM
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import List, Tuple, Optional, Dict, Any

import chromadb
from chromadb.config import Settings as ChromaSettings
from sentence_transformers import SentenceTransformer

from .config import settings

log = logging.getLogger(__name__)

_embed_model: SentenceTransformer | None = None
_chroma_client: chromadb.PersistentClient | None = None
_openai_client = None       # OpenRouter client
_local_llm_client = None    # Local LLM server client (192.168.11.97)

# OpenRouter fallback when local is unavailable — only this model
_OPENROUTER_FALLBACK_MODEL = "openai/gpt-oss-120b:free"


# ─── Singleton helpers ────────────────────────────────────────────────────────

def _get_openai_client():
    """OpenRouter client — used as fallback when local LLM is unreachable."""
    global _openai_client
    if _openai_client is None:
        from openai import OpenAI
        _openai_client = OpenAI(
            api_key=settings.OPENROUTER_API_KEY,
            base_url="https://openrouter.ai/api/v1",
        )
    return _openai_client


def _get_local_client():
    """OpenAI-compatible client pointing at the local LLM server."""
    global _local_llm_client
    if _local_llm_client is None:
        from openai import OpenAI
        base = settings.LOCAL_LLM_URL.rstrip("/")
        # Ensure it ends with /v1 for the OpenAI-compatible path
        if not base.endswith("/v1"):
            base = f"{base}/v1"
        _local_llm_client = OpenAI(
            api_key="local",   # most local servers accept any non-empty key
            base_url=base,
        )
    return _local_llm_client


def _get_embed_model() -> SentenceTransformer:
    global _embed_model
    if _embed_model is None:
        log.info(f"Loading embedding model: {settings.EMBEDDING_MODEL}")
        _embed_model = SentenceTransformer(settings.EMBEDDING_MODEL)
    return _embed_model


def _get_chroma() -> chromadb.PersistentClient:
    global _chroma_client
    if _chroma_client is None:
        _chroma_client = chromadb.PersistentClient(
            path=settings.CHROMA_PERSIST_DIR,
            settings=ChromaSettings(anonymized_telemetry=False),
        )
    return _chroma_client


# ─── Chunking ─────────────────────────────────────────────────────────────────

def _chunk_text(text: str, chunk_size: int = 512, overlap: int = 64) -> List[str]:
    words = text.split()
    chunks = []
    i = 0
    while i < len(words):
        chunk = " ".join(words[i: i + chunk_size])
        if chunk.strip():
            chunks.append(chunk)
        i += chunk_size - overlap
    return chunks


# ─── Ingest ───────────────────────────────────────────────────────────────────

def ingest_extraction_result(collection_name: str, extraction_result: dict) -> int:
    """Stores all text/table/code chunks into a ChromaDB collection. Returns total chunks stored."""
    client = _get_chroma()
    model  = _get_embed_model()

    try:
        client.delete_collection(collection_name)
    except Exception:
        pass

    collection = client.create_collection(
        name=collection_name,
        metadata={"hnsw:space": "cosine"},
    )

    all_texts: List[str]  = []
    all_metas: List[dict] = []
    all_ids:   List[str]  = []

    doc_path = extraction_result.get("doc_path", "")
    fmt      = extraction_result.get("format", "")

    for idx, item in enumerate(extraction_result.get("items", [])):
        raw_content = item.get("content", "")
        item_type   = item.get("type", "text")
        meta        = item.get("meta", {})

        if isinstance(raw_content, dict):
            raw_content = raw_content.get("ocr_text", "") or str(raw_content)
        raw_content = str(raw_content).strip()
        if not raw_content:
            continue

        if item_type in ("code", "table") or len(raw_content.split()) <= 512:
            texts_to_add = [raw_content]
        else:
            texts_to_add = _chunk_text(raw_content)

        for ci, chunk in enumerate(texts_to_add):
            chunk = chunk.strip()
            if not chunk:
                continue
            chunk_meta = {
                "item_type":   item_type,
                "doc_path":    doc_path,
                "format":      fmt,
                "item_index":  idx,
                "chunk_index": ci,
            }
            for k, v in meta.items():
                if isinstance(v, (str, int, float, bool)):
                    chunk_meta[k] = v
                else:
                    chunk_meta[k] = str(v)

            all_texts.append(chunk)
            all_metas.append(chunk_meta)
            all_ids.append(f"{collection_name}_{idx}_{ci}")

    if not all_texts:
        return 0

    BATCH = 128
    for start in range(0, len(all_texts), BATCH):
        batch_texts = all_texts[start: start + BATCH]
        batch_metas = all_metas[start: start + BATCH]
        batch_ids   = all_ids[start:  start + BATCH]
        embeddings  = model.encode(batch_texts, show_progress_bar=False).tolist()
        collection.add(
            documents=batch_texts,
            embeddings=embeddings,
            metadatas=batch_metas,
            ids=batch_ids,
        )

    log.info(f"Ingested {len(all_texts)} chunks into '{collection_name}'")
    return len(all_texts)


def ingest_into_kb_collection(kb_collection_name: str, document_collection_name: str, doc_original_name: str) -> int:
    """
    Copies all chunks from a document collection into a KB collection,
    adding doc_original_name to each chunk's metadata.
    Returns number of chunks copied.
    """
    client = _get_chroma()
    model  = _get_embed_model()

    try:
        src = client.get_collection(document_collection_name)
    except Exception:
        log.warning(f"Source collection '{document_collection_name}' not found")
        return 0

    count = src.count()
    if count == 0:
        return 0

    results = src.get(include=["documents", "metadatas", "embeddings"])
    docs  = results.get("documents", [])
    metas = results.get("metadatas", [])
    ids   = results.get("ids", [])
    embeddings = results.get("embeddings", [])

    try:
        kb_col = client.get_collection(kb_collection_name)
    except Exception:
        kb_col = client.create_collection(
            name=kb_collection_name,
            metadata={"hnsw:space": "cosine"},
        )

    # Use existing count as offset so IDs never collide with previously added chunks
    existing_count = kb_col.count()
    new_ids   = [f"kb_{kb_collection_name}_{existing_count + i}" for i in range(len(docs))]
    new_metas = []
    for m in metas:
        nm = dict(m)
        nm["source_doc"] = doc_original_name
        new_metas.append(nm)

    BATCH = 128
    for start in range(0, len(docs), BATCH):
        kb_col.add(
            documents=docs[start: start + BATCH],
            embeddings=embeddings[start: start + BATCH],
            metadatas=new_metas[start: start + BATCH],
            ids=new_ids[start: start + BATCH],
        )

    log.info(f"Copied {len(docs)} chunks into KB collection '{kb_collection_name}'")
    return len(docs)


def ingest_note(user_notes_collection: str, note_id: int, title: str, content: str) -> None:
    """Store a note as searchable chunks in user's notes collection."""
    client = _get_chroma()
    model  = _get_embed_model()

    try:
        col = client.get_collection(user_notes_collection)
    except Exception:
        col = client.create_collection(
            name=user_notes_collection,
            metadata={"hnsw:space": "cosine"},
        )

    full_text = f"{title}\n\n{content}"
    chunks = _chunk_text(full_text) if len(full_text.split()) > 512 else [full_text]

    texts, metas, ids = [], [], []
    for ci, chunk in enumerate(chunks):
        texts.append(chunk)
        metas.append({"note_id": note_id, "title": title, "chunk_index": ci})
        ids.append(f"note_{note_id}_{ci}")

    if not texts:
        return

    # Remove any existing chunks for this note_id before re-inserting
    try:
        existing = col.get(where={"note_id": note_id})
        if existing.get("ids"):
            col.delete(ids=existing["ids"])
    except Exception:
        pass

    embeddings = model.encode(texts, show_progress_bar=False).tolist()
    col.add(documents=texts, embeddings=embeddings, metadatas=metas, ids=ids)


# ─── Retrieval ────────────────────────────────────────────────────────────────

def retrieve(collection_name: str, query: str, top_k: int = 6) -> List[dict]:
    """Return top-k chunks with their metadata from a single collection."""
    client = _get_chroma()
    model  = _get_embed_model()

    try:
        collection = client.get_collection(collection_name)
    except Exception:
        return []

    query_emb = model.encode([query], show_progress_bar=False).tolist()
    n = min(top_k, collection.count())
    if n == 0:
        return []

    results = collection.query(
        query_embeddings=query_emb,
        n_results=n,
        include=["documents", "metadatas", "distances"],
    )

    chunks = []
    for doc, meta, dist in zip(
        results.get("documents", [[]])[0],
        results.get("metadatas", [[]])[0],
        results.get("distances",  [[]])[0],
    ):
        chunks.append({"text": doc, "metadata": meta, "score": round(1 - dist, 4)})
    return chunks


def retrieve_multi(collection_names: List[str], query: str, top_k: int = 6) -> List[dict]:
    """Retrieve from multiple collections and merge, dedup, sort by score."""
    all_chunks: List[dict] = []
    per_col = max(4, top_k // max(len(collection_names), 1))
    for col in collection_names:
        chunks = retrieve(col, query, top_k=per_col)
        for c in chunks:
            c["_col"] = col
        all_chunks.extend(chunks)

    # Sort by score descending, deduplicate by text
    seen = set()
    merged = []
    for c in sorted(all_chunks, key=lambda x: x["score"], reverse=True):
        key = c["text"][:120]
        if key not in seen:
            seen.add(key)
            merged.append(c)

    return merged[:top_k]


def retrieve_from_text(text: str, query: str, top_k: int = 6) -> List[dict]:
    """
    Lightweight retrieval from raw text (e.g. screenshot OCR result).
    Chunks the text and does a simple keyword-overlap scoring (no embeddings needed for small texts).
    """
    chunks = _chunk_text(text, chunk_size=200, overlap=40) if len(text.split()) > 200 else [text]
    query_words = set(query.lower().split())
    scored = []
    for chunk in chunks:
        chunk_words = set(chunk.lower().split())
        score = len(query_words & chunk_words) / max(len(query_words), 1)
        scored.append({"text": chunk, "metadata": {"item_type": "screenshot"}, "score": round(score, 4)})
    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]


# ─── Prompt builders ──────────────────────────────────────────────────────────

def _build_prompt(question: str, context_chunks: List[dict], extra_context: str = "") -> str:
    context_parts = []
    for i, chunk in enumerate(context_chunks, 1):
        meta = chunk.get("metadata", {})
        loc  = ""
        if "page" in meta:
            loc = f" [Page {meta['page']}]"
        elif "slide" in meta:
            loc = f" [Slide {meta['slide']}]"
        elif "sheet_name" in meta:
            loc = f" [Sheet: {meta['sheet_name']}]"
        elif meta.get("item_type") == "screenshot":
            loc = " [Screenshot]"
        elif "source_doc" in meta:
            loc = f" [Doc: {meta['source_doc']}]"
        elif "title" in meta:
            loc = f" [Note: {meta['title']}]"
        context_parts.append(f"[Source {i}{loc}]\n{chunk['text']}")

    context_str = "\n\n---\n\n".join(context_parts)
    extra = f"\n\nADDITIONAL CONTEXT:\n{extra_context}" if extra_context else ""

    return f"""You are an expert document analyst. Answer the user's question using ONLY the provided excerpts.
Be precise, cite sources by their [Source N] label, and if the answer is not in the excerpts say so clearly.

EXCERPTS:
{context_str}{extra}

QUESTION: {question}

ANSWER (cite sources inline like [Source 1], [Source 2]):"""


def _build_vision_prompt(question: str, screenshot_b64: str) -> list:
    """Build a multimodal message list for vision-capable models."""
    return [
        {
            "role": "user",
            "content": [
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:image/png;base64,{screenshot_b64}"},
                },
                {"type": "text", "text": question},
            ],
        }
    ]


# ─── LLM calls ────────────────────────────────────────────────────────────────

def _call_with_fallback(prompt: str | list, requested_model: str = "") -> Tuple[str, str]:
    """
    Routes to local Ollama or OpenRouter based on the selected model_id.
    - model_id matches a "local" provider entry  → local Ollama server
    - model_id is an OpenRouter model id         → OpenRouter
    - local call fails                           → falls back to OpenRouter gpt-oss-120b
    Returns (answer, model_used).
    """
    from .config import AVAILABLE_MODELS
    messages = prompt if isinstance(prompt, list) else [{"role": "user", "content": prompt}]

    # Determine if the requested model is a local one
    model_info = next((m for m in AVAILABLE_MODELS if m.model_id == requested_model), None)
    is_local = model_info is not None and model_info.provider == "local"

    # ── Local Ollama path ─────────────────────────────────────────────────────
    if is_local and settings.LOCAL_LLM_URL:
        try:
            lc = _get_local_client()
            resp = lc.chat.completions.create(
                model=requested_model,
                messages=messages,
                temperature=0.1,
                max_tokens=1024,
            )
            answer = resp.choices[0].message.content.strip()
            log.info(f"Local LLM answered model={requested_model}")
            return answer, requested_model
        except Exception as e:
            log.warning(f"Local LLM failed ({requested_model}): {e} — falling back to OpenRouter")
            # Fall through to OpenRouter fallback below

    # ── OpenRouter path ───────────────────────────────────────────────────────
    # Use the requested model if it's an OpenRouter model, else use the fallback
    openrouter_model = requested_model if (model_info and model_info.provider == "openrouter") else _OPENROUTER_FALLBACK_MODEL
    try:
        oc = _get_openai_client()
        resp = oc.chat.completions.create(
            model=openrouter_model,
            messages=messages,
            temperature=0.1,
            max_tokens=1024,
            extra_headers={
                "HTTP-Referer": "http://localhost:5173",
                "X-Title": "DocRAG",
            },
        )
        answer = resp.choices[0].message.content.strip()
        log.info(f"OpenRouter answered model={openrouter_model}")
        return answer, openrouter_model
    except Exception as e:
        # If the chosen OpenRouter model failed, try the designated fallback
        if openrouter_model != _OPENROUTER_FALLBACK_MODEL:
            log.warning(f"OpenRouter model {openrouter_model} failed: {e} — trying fallback")
            try:
                oc = _get_openai_client()
                resp = oc.chat.completions.create(
                    model=_OPENROUTER_FALLBACK_MODEL,
                    messages=messages,
                    temperature=0.1,
                    max_tokens=1024,
                    extra_headers={"HTTP-Referer": "http://localhost:5173", "X-Title": "DocRAG"},
                )
                return resp.choices[0].message.content.strip(), _OPENROUTER_FALLBACK_MODEL
            except Exception as e2:
                log.error(f"All models failed: {e2}")
                return f"LLM error: {e2}", _OPENROUTER_FALLBACK_MODEL
        log.error(f"OpenRouter fallback also failed: {e}")
        return f"LLM error: {e}", _OPENROUTER_FALLBACK_MODEL


# ─── Main RAG entry points ────────────────────────────────────────────────────

def chat_with_document(
    collection_name: str,
    question: str,
    top_k: int = 6,
    provider: Optional[str] = None,
    model: Optional[str] = None,
) -> Tuple[str, List[dict]]:
    """Single-document RAG (backward compat)."""
    chunks = retrieve(collection_name, question, top_k=top_k)
    if not chunks:
        return "No relevant content found in the document for this question.", []

    if not settings.OPENROUTER_API_KEY:
        return "No OPENROUTER_API_KEY configured. Please set it in your .env file.", chunks

    prompt = _build_prompt(question, chunks)
    answer, model_used = _call_with_fallback(prompt, model or settings.LLM_MODEL)
    return answer, chunks


def chat_with_context(
    question: str,
    # Priority-ordered context inputs
    screenshot_text: Optional[str] = None,        # 1. Screenshot OCR text
    document_collections: Optional[List[str]] = None,  # 2. Uploaded docs (collection names)
    kb_collection: Optional[str] = None,          # 3. Knowledge base collection
    reference_chat_summary: Optional[str] = None, # 4. Reference chat summary
    notes_collection: Optional[str] = None,       # 5. Notes collection
    top_k: int = 6,
    model: Optional[str] = None,
) -> Tuple[str, List[dict], str]:
    """
    Full RAG with priority-based context selection.
    Returns (answer, source_chunks, context_type_used).

    Priority:
    1. Screenshot context (vision or OCR-based)
    2. Uploaded document(s) context
    3. Knowledge base context
    4. Reference chat context
    5. Notes context
    6. General LLM (no context)
    """
    if not settings.OPENROUTER_API_KEY:
        return "No OPENROUTER_API_KEY configured. Please set it in your .env file.", [], "none"

    requested_model = model or settings.LLM_MODEL

    # 1. Screenshot context
    if screenshot_text:
        chunks = retrieve_from_text(screenshot_text, question, top_k=top_k)
        extra = f"[Screenshot content extracted via OCR]\n{screenshot_text[:800]}"
        prompt = _build_prompt(question, chunks, extra_context=extra)
        answer, _ = _call_with_fallback(prompt, requested_model)
        return answer, chunks, "screenshot"

    # 2. Uploaded documents
    if document_collections:
        chunks = retrieve_multi(document_collections, question, top_k=top_k)
        if chunks:
            prompt = _build_prompt(question, chunks)
            answer, _ = _call_with_fallback(prompt, requested_model)
            return answer, chunks, "document"

    # 3. Knowledge base
    if kb_collection:
        chunks = retrieve(kb_collection, question, top_k=top_k)
        if chunks:
            prompt = _build_prompt(question, chunks)
            answer, _ = _call_with_fallback(prompt, requested_model)
            return answer, chunks, "knowledge_base"

    # 4. Reference chat summary as additional context
    if reference_chat_summary:
        extra = f"[Reference chat context]\n{reference_chat_summary}"
        prompt = _build_prompt(question, [], extra_context=extra)
        answer, _ = _call_with_fallback(prompt, requested_model)
        return answer, [], "reference_chat"

    # 5. Notes
    if notes_collection:
        chunks = retrieve(notes_collection, question, top_k=top_k)
        if chunks:
            prompt = _build_prompt(question, chunks)
            answer, _ = _call_with_fallback(prompt, requested_model)
            return answer, chunks, "notes"

    # 6. No context — guard response
    return (
        "Please upload a document or select a knowledge base from existing knowledge bases to start chatting.",
        [],
        "none",
    )


def search_documents(collection_names: List[str], query: str, top_k: int = 10) -> List[dict]:
    """Search across multiple document collections. Returns enriched results."""
    return retrieve_multi(collection_names, query, top_k=top_k)


def summarize_chat_for_reference(messages: List[Dict[str, Any]], model: Optional[str] = None) -> str:
    """Produce a concise summary of a chat for use as reference context."""
    if not messages or not settings.OPENROUTER_API_KEY:
        return ""

    history_text = "\n".join(
        f"{m['role'].upper()}: {m['content'][:300]}" for m in messages[:20]
    )
    prompt = (
        f"Summarize this conversation in 3-5 sentences capturing the key topics, "
        f"documents discussed, and conclusions reached:\n\n{history_text}\n\nSUMMARY:"
    )
    answer, _ = _call_with_fallback(prompt, model or settings.LLM_MODEL)
    return answer
