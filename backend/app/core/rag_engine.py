"""
RAG Engine — ChromaDB + sentence-transformers embeddings + LLM chat.
Supports OpenAI, Anthropic, or a simple local fallback.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import List, Tuple

import chromadb
from chromadb.config import Settings as ChromaSettings
from sentence_transformers import SentenceTransformer

from .config import settings

log = logging.getLogger(__name__)

_embed_model: SentenceTransformer | None = None
_chroma_client: chromadb.PersistentClient | None = None


# ─── Singleton helpers ────────────────────────────────────────────────────────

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
    """Simple word-boundary chunker with overlap."""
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
    """
    Takes the dict returned by extract_document() and stores all text/table/code
    chunks into a ChromaDB collection.  Returns total chunks stored.
    """
    client = _get_chroma()
    model  = _get_embed_model()

    # Delete existing collection to allow re-ingestion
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

        # Normalise content to string
        if isinstance(raw_content, dict):
            raw_content = raw_content.get("ocr_text", "") or str(raw_content)
        raw_content = str(raw_content).strip()
        if not raw_content:
            continue

        # Chunk long texts; keep code/tables as single chunks
        if item_type in ("code", "table") or len(raw_content.split()) <= 512:
            texts_to_add = [raw_content]
        else:
            texts_to_add = _chunk_text(raw_content)

        for ci, chunk in enumerate(texts_to_add):
            chunk = chunk.strip()
            if not chunk:
                continue
            chunk_meta = {
                "item_type":  item_type,
                "doc_path":   doc_path,
                "format":     fmt,
                "item_index": idx,
                "chunk_index": ci,
            }
            # Flatten meta values to str/int/float/bool (ChromaDB requirement)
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

    # Embed in batches of 128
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

    log.info(f"Ingested {len(all_texts)} chunks into collection '{collection_name}'")
    return len(all_texts)


# ─── Retrieval ────────────────────────────────────────────────────────────────

def retrieve(collection_name: str, query: str, top_k: int = 6) -> List[dict]:
    """Return top-k chunks with their metadata."""
    client = _get_chroma()
    model  = _get_embed_model()

    try:
        collection = client.get_collection(collection_name)
    except Exception:
        return []

    query_emb = model.encode([query], show_progress_bar=False).tolist()
    results   = collection.query(
        query_embeddings=query_emb,
        n_results=min(top_k, collection.count()),
        include=["documents", "metadatas", "distances"],
    )

    chunks = []
    docs   = results.get("documents", [[]])[0]
    metas  = results.get("metadatas", [[]])[0]
    dists  = results.get("distances",  [[]])[0]

    for doc, meta, dist in zip(docs, metas, dists):
        chunks.append({
            "text":      doc,
            "metadata":  meta,
            "score":     round(1 - dist, 4),  # cosine similarity
        })
    return chunks


# ─── LLM chat ─────────────────────────────────────────────────────────────────

def _build_prompt(question: str, context_chunks: List[dict]) -> str:
    context_parts = []
    for i, chunk in enumerate(context_chunks, 1):
        meta = chunk["metadata"]
        loc  = ""
        if "page" in meta:
            loc = f" [Page {meta['page']}]"
        elif "slide" in meta:
            loc = f" [Slide {meta['slide']}]"
        elif "sheet_name" in meta:
            loc = f" [Sheet: {meta['sheet_name']}]"
        context_parts.append(f"[Source {i}{loc}]\n{chunk['text']}")

    context_str = "\n\n---\n\n".join(context_parts)

    return f"""You are an expert document analyst. Answer the user's question using ONLY the provided document excerpts.
Be precise, cite sources by their [Source N] label, and if the answer is not in the excerpts say so clearly.

DOCUMENT EXCERPTS:
{context_str}

QUESTION: {question}

ANSWER (cite sources inline like [Source 1], [Source 2]):"""


def _call_openrouter(prompt: str, model: str) -> str:
    """
    OpenRouter uses the OpenAI-compatible chat completions API.
    Base URL: https://openrouter.ai/api/v1
    """
    from openai import OpenAI
    client = OpenAI(
        api_key=settings.OPENROUTER_API_KEY,
        base_url="https://openrouter.ai/api/v1",
    )
    resp = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.1,
        max_tokens=1024,
        extra_headers={
            "HTTP-Referer": "http://localhost:5173",
            "X-Title": "DocRAG",
        },
    )
    return resp.choices[0].message.content.strip()


def _call_no_key(prompt: str) -> str:
    """Extractive fallback when no API key is configured."""
    return (
        "No OPENROUTER_API_KEY configured. "
        "Please set it in your .env file.\n\n"
        "Relevant excerpts from your document:\n\n"
        + "\n\n---\n\n".join(
            c["text"][:400] for c in prompt.split("[Source")[:4]
            if isinstance(c, str)
        )[:1200]
    )


def chat_with_document(
    collection_name: str,
    question: str,
    top_k: int = 6,
    provider: Optional[str] = None,
    model: Optional[str] = None,
) -> Tuple[str, List[dict]]:
    """
    Full RAG pipeline: retrieve → build prompt → call LLM via OpenRouter.
    On 429 rate-limit, automatically falls back through all other available
    models until one succeeds.  Returns (answer_text, source_chunks).
    """
    chunks = retrieve(collection_name, question, top_k=top_k)
    if not chunks:
        return "No relevant content found in the document for this question.", []

    if not settings.OPENROUTER_API_KEY:
        return _call_no_key(""), chunks

    prompt         = _build_prompt(question, chunks)
    requested_model = model or settings.LLM_MODEL

    # Build fallback list: requested model first, then every other model
    from .config import AVAILABLE_MODELS
    all_model_ids   = [requested_model] + [
        m.model_id for m in AVAILABLE_MODELS if m.model_id != requested_model
    ]

    last_error = None
    for attempt_model in all_model_ids:
        try:
            answer = _call_openrouter(prompt, attempt_model)
            if attempt_model != requested_model:
                log.info(f"Fell back to {attempt_model} after rate-limit on {requested_model}")
                # Prepend a small notice so the user knows which model answered
                answer = f"[Answered by {attempt_model} — original model was rate-limited]\n\n{answer}"
            return answer, chunks
        except Exception as e:
            err_str = str(e)
            if "429" in err_str or "rate" in err_str.lower():
                log.warning(f"Rate-limited on {attempt_model}, trying next…")
                last_error = e
                continue
            if "404" in err_str or "No endpoints found" in err_str:
                log.warning(f"Model unavailable on {attempt_model} (404), trying next…")
                last_error = e
                continue
            # Other errors — stop immediately
            log.error(f"OpenRouter error (model={attempt_model}): {e}")
            return f"LLM error: {e}", chunks

    return (
        f"All models are currently unavailable or rate-limited. Please wait 30 seconds and try again.\n"
        f"Last error: {last_error}",
        chunks,
    )
