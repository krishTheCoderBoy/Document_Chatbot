# DocRAG — Full Technical Documentation

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [System Architecture](#2-system-architecture)
3. [Technology Stack](#3-technology-stack)
4. [Project Structure](#4-project-structure)
5. [How extraction.py Is Called](#5-how-extractionpy-is-called)
6. [How the RAG Engine Works](#6-how-the-rag-engine-works)
7. [Database Design (SQLite)](#7-database-design-sqlite)
8. [Authentication Flow (JWT)](#8-authentication-flow-jwt)
9. [API Endpoints Reference](#9-api-endpoints-reference)
10. [Frontend Architecture (React)](#10-frontend-architecture-react)
11. [OpenRouter LLM Integration](#11-openrouter-llm-integration)
12. [Complete Request-to-Answer Flow](#12-complete-request-to-answer-flow)
13. [Key Design Decisions](#13-key-design-decisions)

---

## 1. Project Overview

**DocRAG** is a full-stack AI-powered document chatbot. You upload any document (PDF, Word, Excel, PowerPoint, CSV, image, etc.), the system extracts all content from it, stores it in a vector database, and then lets you ask natural language questions. The system finds the most relevant pieces of your document and passes them to an LLM to generate a precise, grounded answer with source citations.

**Core capability in one sentence:** Upload a document → ask a question → get a pinpoint answer that tells you exactly which page/slide/table the answer came from.

---

## 2. System Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     USER BROWSER                                │
│                 React + Vite (port 5173)                        │
│   AuthPage │ DocumentsPage │ ChatPage + ModelSelector          │
└──────────────────────┬──────────────────────────────────────────┘
                       │ HTTP (Axios)
                       ▼
┌─────────────────────────────────────────────────────────────────┐
│                  FastAPI Backend (port 8000)                    │
│                                                                 │
│  /auth/*          /documents/*          /chat/*                │
│  signup, login    upload, list,         ask, sessions,         │
│                   delete                messages, models       │
│                                                                 │
│  ┌─────────────┐  ┌──────────────────┐  ┌──────────────────┐  │
│  │  SQLite DB  │  │  extraction.py   │  │   rag_engine.py  │  │
│  │  (users,    │  │  (background     │  │  (ChromaDB +     │  │
│  │  documents, │  │   task)          │  │   embeddings +   │  │
│  │  sessions,  │  └──────────────────┘  │   OpenRouter)    │  │
│  │  messages)  │         │              └──────────────────┘  │
│  └─────────────┘         ▼                       │             │
│                  ┌──────────────────┐             ▼             │
│                  │  uploads/ (disk) │   ┌──────────────────┐   │
│                  └──────────────────┘   │  chroma_db/      │   │
│                                         │  (vector store)  │   │
│                                         └──────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
                                                  │
                                                  │ HTTPS
                                                  ▼
                                    ┌─────────────────────────┐
                                    │   OpenRouter API        │
                                    │   (12 free LLM models)  │
                                    └─────────────────────────┘
```

---

## 3. Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React 18 + Vite | UI framework |
| Styling | Tailwind CSS v3 | Utility-first CSS |
| HTTP Client | Axios | API calls from browser |
| Routing | React Router v6 | Page navigation |
| Backend | FastAPI (Python) | REST API server |
| ASGI Server | Uvicorn | Runs FastAPI |
| Auth | JWT + bcrypt | Secure login tokens |
| SQL Database | SQLite + SQLAlchemy | User/document/chat data |
| Vector Database | ChromaDB | Stores document embeddings |
| Embedding Model | sentence-transformers/all-MiniLM-L6-v2 | Converts text to vectors |
| LLM Provider | OpenRouter API | Access to 12 free LLM models |
| LLM SDK | openai Python SDK | OpenRouter is OpenAI-compatible |
| Extraction | extraction.py (custom) | Parses PDF/DOCX/XLSX/etc. |
| PDF parsing | PyMuPDF + pdfplumber | Text + table extraction |
| Word parsing | python-docx | DOCX/DOC extraction |
| Excel parsing | openpyxl + pandas | XLSX/XLS extraction |
| PPT parsing | python-pptx | PPTX extraction |
| OCR | EasyOCR + OpenCV | Text from images |

---

## 4. Project Structure

```
extraction_folder/
├── extraction_copy/
│   ├── extraction.py          ← The core document parser
│   └── venv/                  ← Python venv with extraction deps
│
└── rag_app/
    ├── backend/
    │   ├── run.py             ← Entry point (starts uvicorn)
    │   ├── .env               ← Secrets (API keys, DB path)
    │   ├── requirements.txt
    │   ├── rag_app.db         ← SQLite database file (created on first run)
    │   ├── chroma_db/         ← ChromaDB vector store (persisted to disk)
    │   ├── uploads/           ← Uploaded document files
    │   └── app/
    │       ├── main.py        ← FastAPI app, CORS, startup hook
    │       ├── core/
    │       │   ├── config.py  ← Settings + model registry
    │       │   ├── security.py← bcrypt + JWT functions
    │       │   ├── deps.py    ← Bearer token auth dependency
    │       │   └── rag_engine.py ← ChromaDB + embedding + LLM
    │       ├── db/
    │       │   └── database.py← SQLAlchemy models + session
    │       └── routers/
    │           ├── auth.py    ← /auth/signup, /auth/login
    │           ├── documents.py← /documents/ upload/list/delete
    │           └── chat.py    ← /chat/ask, sessions, models
    │
    └── frontend/
        └── src/
            ├── App.jsx        ← Routes + protected layout
            ├── main.jsx       ← React entry point
            ├── index.css      ← Tailwind base + scroll fix
            ├── api/
            │   └── client.js  ← Axios instance with auth header
            ├── context/
            │   └── AuthContext.jsx ← Global user + token state
            ├── components/
            │   └── Sidebar.jsx← Navigation sidebar
            └── pages/
                ├── AuthPage.jsx      ← Login / Signup
                ├── DocumentsPage.jsx ← Upload + status list
                └── ChatPage.jsx      ← Chat UI + model selector
```

---

## 5. How extraction.py Is Called

This is the most important integration point. Here is the **exact call chain**, step by step.

### Step 1 — User uploads a file (frontend)

In `DocumentsPage.jsx`, when a file is dropped:

```javascript
// DocumentsPage.jsx
const fd = new FormData();
fd.append("file", file);
await api.post("/documents/upload", fd);
```

Axios sends a `multipart/form-data` POST request to the backend.

---

### Step 2 — FastAPI receives the file (`documents.py`)

```python
# routers/documents.py — POST /documents/upload
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
```

FastAPI does three things immediately:

1. **Validates** the file extension against an allowed list
2. **Saves the file to disk** with a UUID filename (e.g. `a3f9c1...pdf`)
3. **Creates a DB record** with `status = "processing"`
4. **Schedules a background task** and immediately returns `{"id": 2, "status": "processing"}` to the frontend

```python
# The file is saved here:
unique_name = f"{uuid.uuid4().hex}{suffix}"
dest = UPLOAD_DIR / unique_name
with dest.open("wb") as f:
    shutil.copyfileobj(file.file, f)

# DB record created:
doc = Document(user_id=current_user.id, filename=unique_name, status="processing")
db.add(doc); db.commit()

# Background task registered — runs AFTER the HTTP response is sent:
background_tasks.add_task(_process_document, doc.id, dest, settings.DATABASE_URL)
```

> **Why background task?** Extraction can take 30–90 seconds for large files. If we blocked the HTTP response, the browser would time out. By using `BackgroundTasks`, the API instantly returns `"processing"` and the extraction runs asynchronously.

---

### Step 3 — Background task calls extraction.py (`_process_document`)

This is where `extraction.py` is actually called:

```python
# routers/documents.py — _process_document()
def _process_document(doc_id: int, file_path: Path, db_url: str):

    # 1. Dynamically add extraction_copy/ to Python's import path
    extraction_copy = Path(__file__).parents[4] / "extraction_copy"
    sys.path.insert(0, str(extraction_copy))

    # 2. Import the extractor (only now, not at server startup)
    from extraction import extract_document

    # 3. Call it — this does ALL the parsing
    result = extract_document(file_path)

    # 4. Pass the result to the RAG engine for ingestion
    collection_name = _safe_collection_name(doc_id, doc.original_name)
    total_chunks = ingest_extraction_result(collection_name, result)

    # 5. Update DB status to "ready"
    doc.status = "ready"
    doc.collection_name = collection_name
    doc.total_chunks = total_chunks
    db.commit()
```

> **Why `sys.path.insert`?** `extraction.py` lives in a separate folder (`extraction_copy/`) outside the `rag_app` package. We cannot do a normal Python import. Instead, we dynamically add that folder to Python's search path at runtime, then import it like any other module.

---

### Step 4 — What extract_document() returns

`extraction.py` returns a Python dictionary like this:

```python
{
    "doc_path": "/path/to/file.pdf",
    "format": ".pdf",
    "total_units": 12,         # pages / slides / sheets
    "items": [
        {
            "type": "text",    # "text" | "table" | "code" | "image" | "slide"
            "content": "Introduction to seaborn...",
            "meta": {
                "page": 1,
                "source": "pymupdf",
                "section_hint": "1. Introduction"
            }
        },
        {
            "type": "table",
            "content": "Name\tAge\tScore\nAlice\t25\t98",
            "meta": {
                "page": 3,
                "source": "table_pdfplumber"
            }
        },
        {
            "type": "image",
            "content": {"ocr_text": "Figure 1: Distribution plot"},
            "meta": {
                "page": 4,
                "source": "image_ocr"
            }
        }
        # ... more items
    ]
}
```

### What extraction.py does internally (per file type)

| File Type | Primary Parser | Fallback | Images/OCR |
|---|---|---|---|
| PDF | PyMuPDF (rawdict) | pdfplumber | EasyOCR on embedded images |
| DOCX/DOC | python-docx | LibreOffice convert | EasyOCR on embedded images |
| XLSX/XLS | openpyxl | pandas/xlrd | EasyOCR on sheet images |
| PPTX/PPT | python-pptx | LibreOffice convert | EasyOCR on picture shapes |
| CSV/TSV | pandas | — | — |
| TXT/MD | plain read | — | — |
| Images | — | — | EasyOCR directly |
| EPUB/ODT/RTF | pandoc | — | — |

For PDFs specifically, there are **3 layers** of extraction:
1. **PyMuPDF rawdict** — fastest, gets text with coordinates
2. **pdfplumber** — fallback for Type3/CID fonts PyMuPDF can't decode
3. **Full-page OCR** — last resort for scanned/image-only PDFs

---

## 6. How the RAG Engine Works

The RAG engine (`rag_engine.py`) has three responsibilities: **ingestion**, **retrieval**, and **generation**.

### 6a. Ingestion — storing document content in ChromaDB

Called immediately after `extract_document()` returns:

```python
# rag_engine.py
def ingest_extraction_result(collection_name: str, extraction_result: dict) -> int:
```

**Step-by-step:**

```
extraction_result["items"]
        │
        ▼
For each item (text / table / code / image / slide):
        │
        ├── If item_type is "code" or "table"
        │   └── Keep as ONE chunk (don't split — context matters)
        │
        ├── If text is ≤ 512 words
        │   └── Keep as ONE chunk
        │
        └── If text is > 512 words
            └── Split into overlapping chunks
                chunk_size = 512 words
                overlap    = 64 words  ← prevents answer being cut at boundary
        │
        ▼
Each chunk gets metadata attached:
    { item_type, doc_path, format, page, slide, sheet_name, section_hint, ... }
        │
        ▼
Embed in batches of 128 using sentence-transformers:
    model.encode(batch_texts) → float32 vector of 384 dimensions
        │
        ▼
Store in ChromaDB collection:
    collection.add(documents, embeddings, metadatas, ids)
        │
        ▼
Returns: total number of chunks stored (e.g. 104)
```

**Why overlapping chunks?** If an answer spans two chunks (e.g. "The conclusion is on page 5..."), overlap ensures neither chunk is missing context from the boundary.

**ChromaDB collection naming:** Each document gets its own isolated collection named `doc_{id}_{filename_stem}` (e.g. `doc_2_Seaborn_Complete_Session`). This means multiple users' documents never interfere with each other.

---

### 6b. Retrieval — finding relevant chunks

When you ask a question, the system must find the most relevant pieces of the document before calling the LLM:

```python
# rag_engine.py
def retrieve(collection_name: str, query: str, top_k: int = 6) -> List[dict]:
```

**Step-by-step:**

```
User question: "What is Seaborn used for?"
        │
        ▼
Embed the question using the SAME model:
    model.encode(["What is Seaborn used for?"]) → 384-dim vector
        │
        ▼
Query ChromaDB using cosine similarity:
    collection.query(query_embeddings=[...], n_results=6)
        │
        ▼
ChromaDB returns the 6 closest chunks by cosine distance
        │
        ▼
Convert distance to similarity score:
    score = 1 - cosine_distance   (range: 0.0 to 1.0, higher = more relevant)
        │
        ▼
Returns list of 6 chunks with text + metadata + score
```

**Why cosine similarity?** It measures the angle between two vectors — a score of 1.0 means identical meaning, 0.0 means completely unrelated. It's direction-based (not magnitude-based), so a short sentence and a long paragraph about the same topic score similarly.

**Why the same embedding model for both?** The question vector and document chunk vectors must live in the same mathematical space. If you embedded documents with Model A and queries with Model B, the distances would be meaningless.

---

### 6c. Generation — asking the LLM

```python
# rag_engine.py
def chat_with_document(collection_name, question, top_k=6, provider=None, model=None):
```

**Step-by-step:**

```
6 retrieved chunks
        │
        ▼
Build a structured prompt:

    "You are an expert document analyst. Answer using ONLY these excerpts.

    [Source 1 - Page 2]
    Seaborn is a Python visualization library based on matplotlib...

    [Source 2 - Page 5]
    The main features include: heatmaps, scatter plots, violin plots...

    QUESTION: What is Seaborn used for?
    ANSWER (cite sources like [Source 1]):"
        │
        ▼
Call OpenRouter API (with auto-fallback on 429):
    Try requested model → if rate-limited → try next model → ... → try all 12
        │
        ▼
OpenRouter calls the chosen LLM (e.g. Llama 3.3 70B)
        │
        ▼
LLM returns: "Seaborn is a Python visualization library [Source 1]
              used for statistical data visualization [Source 2]..."
        │
        ▼
Return (answer_text, source_chunks) to the chat router
```

**Why top_k=6?** Passing too many chunks bloats the prompt and hits token limits. Passing too few risks missing relevant content. 6 is a good balance for most document Q&A scenarios.

**Why temperature=0.1?** We want factual, precise answers — not creative ones. Low temperature keeps the LLM close to what's literally in the document.

---

## 7. Database Design (SQLite)

Four tables, managed by SQLAlchemy ORM:

```
┌─────────────────────────────────────────────────────────────┐
│ users                                                       │
│  id | username | email | hashed_password | is_active | ... │
└──────────────────────────┬──────────────────────────────────┘
                           │ user_id
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ documents                                                   │
│  id | user_id | filename | original_name | file_format     │
│  total_chunks | collection_name | status | error_msg | ... │
└──────────────────────────┬──────────────────────────────────┘
                           │ document_id
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ chat_sessions                                               │
│  id | user_id | document_id | title | created_at           │
└──────────────────────────┬──────────────────────────────────┘
                           │ session_id
                           ▼
┌─────────────────────────────────────────────────────────────┐
│ chat_messages                                               │
│  id | session_id | role | content | sources | created_at   │
│  role = "user" | "assistant"                               │
│  sources = JSON { model_used, items: [...source chunks] }  │
└─────────────────────────────────────────────────────────────┘
```

**Document status lifecycle:**
```
"processing"  →  "ready"   (extraction + ingestion succeeded)
"processing"  →  "error"   (extraction failed, error_msg populated)
```

**Why SQLite?** No server to set up, single file (`rag_app.db`), perfect for development. Can be swapped to PostgreSQL by just changing `DATABASE_URL` in `.env`.

---

## 8. Authentication Flow (JWT)

### Signup / Login

```
Browser                          FastAPI                     SQLite
   │                                │                            │
   │── POST /auth/signup ──────────►│                            │
   │   {username, email, password}  │                            │
   │                                │── bcrypt.hashpw(pw) ──►   │
   │                                │── INSERT users ──────────►│
   │                                │◄─ user.id = 1 ────────────│
   │                                │── create JWT token         │
   │◄─ {access_token, user} ────────│   payload: {sub: "1",      │
   │                                │   exp: +24h}               │
   │                                │                            │
   │  localStorage.setItem("token") │                            │
```

### Protected Requests

```
Browser                          FastAPI
   │                                │
   │── GET /documents/ ────────────►│
   │   Header: Authorization:       │
   │   Bearer eyJhbGci...           │
   │                                │── decode JWT → user_id=1
   │                                │── query users WHERE id=1
   │                                │── inject user into route
   │◄─ [list of documents] ─────────│
```

**Why JWT?** Stateless — the server doesn't need to store sessions. The token itself contains `user_id` and expiry. The server just verifies the cryptographic signature using `SECRET_KEY`.

**bcrypt** is used for password hashing. It's a one-way hash — even if the database is stolen, passwords cannot be reversed.

---

## 9. API Endpoints Reference

### Auth
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/auth/signup` | No | Create account, returns JWT |
| POST | `/auth/login` | No | Login, returns JWT |

### Documents
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/documents/upload` | Yes | Upload file, triggers background extraction |
| GET | `/documents/` | Yes | List all user's documents |
| GET | `/documents/{id}` | Yes | Get single document status |
| DELETE | `/documents/{id}` | Yes | Delete document + ChromaDB collection |

### Chat
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/chat/models` | Yes | List all 12 available LLM models |
| POST | `/chat/ask` | Yes | Ask a question, runs full RAG pipeline |
| GET | `/chat/sessions` | Yes | List user's chat sessions |
| GET | `/chat/sessions/{id}/messages` | Yes | Get message history |
| DELETE | `/chat/sessions/{id}` | Yes | Delete chat session |

### POST /chat/ask — Request body
```json
{
  "document_id": 2,
  "question": "What is Seaborn?",
  "session_id": null,
  "top_k": 6,
  "provider": "openrouter",
  "model_id": "meta-llama/llama-3.3-70b-instruct:free"
}
```

### POST /chat/ask — Response
```json
{
  "answer": "Seaborn is a Python visualization library [Source 1]...",
  "sources": [
    {
      "text_preview": "Seaborn is a Python data visualization...",
      "score": 0.91,
      "item_type": "text",
      "page": 1
    }
  ],
  "session_id": 3,
  "message_id": 7,
  "model_used": "openrouter/meta-llama/llama-3.3-70b-instruct:free"
}
```

---

## 10. Frontend Architecture (React)

### State Management

No Redux or Zustand — state is kept simple:

- **`AuthContext`** — global React Context holding `{ user, login, signup, logout }`. Stored in `localStorage` so it survives page refresh.
- **Per-page `useState`** — documents list, messages, selected model, etc.

### Route Protection

```jsx
// App.jsx
function ProtectedLayout() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar />
      <Outlet />   {/* renders DocumentsPage or ChatPage */}
    </div>
  );
}
```

If there's no token in localStorage, user is redirected to `/login`. The Axios interceptor also catches any `401` responses and redirects automatically.

### Axios Interceptor (auto-attach token)

```javascript
// api/client.js
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

Every API call automatically gets the JWT header injected — no need to pass it manually.

### Document Processing Auto-Refresh

```javascript
// DocumentsPage.jsx
useEffect(() => {
  const interval = setInterval(() => {
    if (docs.some((d) => d.status === "processing")) {
      fetchDocs();   // polls every 3 seconds while any doc is processing
    }
  }, 3000);
  return () => clearInterval(interval);
}, []);
```

The UI polls every 3 seconds and updates the status badge live — no manual refresh needed.

### Model Selector

The `ModelSelector` component in `ChatPage.jsx`:
1. Fetches `/chat/models` on page load
2. Renders a dropdown grouped by provider (OpenRouter)
3. Shows a "Vision" badge for multimodal models
4. Stores selection in `selectedModel` state
5. Passes `provider` and `model_id` with every `/chat/ask` request

---

## 11. OpenRouter LLM Integration

### Why OpenRouter?

OpenRouter is a unified API gateway that gives access to many LLM models from different providers (Meta, Google, NVIDIA, DeepSeek, etc.) through a **single API key** and a **single endpoint**. All free models are used here — no cost.

### How the API call works

OpenRouter uses the **same interface as the OpenAI API**, just a different `base_url`:

```python
# rag_engine.py
from openai import OpenAI

client = OpenAI(
    api_key=settings.OPENROUTER_API_KEY,
    base_url="https://openrouter.ai/api/v1",   # ← only difference
)

resp = client.chat.completions.create(
    model="meta-llama/llama-3.3-70b-instruct:free",
    messages=[{"role": "user", "content": prompt}],
    temperature=0.1,
    max_tokens=1024,
    extra_headers={
        "HTTP-Referer": "http://localhost:5173",
        "X-Title": "DocRAG",
    },
)
answer = resp.choices[0].message.content.strip()
```

### Auto-Fallback on Rate Limit (429)

Free models are shared — sometimes a model's upstream provider is temporarily overloaded and returns HTTP 429. The system handles this automatically:

```python
# Try requested model, then fall back to all 11 others in order
all_model_ids = [requested_model] + [m.model_id for m in AVAILABLE_MODELS
                                      if m.model_id != requested_model]
for attempt_model in all_model_ids:
    try:
        answer = _call_openrouter(prompt, attempt_model)
        return answer, chunks          # ← success, stop trying
    except Exception as e:
        if "429" in str(e):
            continue                   # ← rate limited, try next
        return f"LLM error: {e}", chunks  # ← real error, stop
```

If a fallback model is used, the answer is prefixed with:
`[Answered by google/gemma-4-31b-it:free — original model was rate-limited]`

### The 12 Free Models

| Model | Provider | Multimodal |
|---|---|---|
| meta-llama/llama-3.3-70b-instruct:free | Meta | No |
| openai/gpt-oss-120b:free | OpenAI | No |
| deepseek/deepseek-v4-flash:free | DeepSeek | No |
| qwen/qwen3-next-80b-a3b-instruct:free | Alibaba | No |
| nvidia/nemotron-3-super-120b-a12b:free | NVIDIA | No |
| nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free | NVIDIA | Yes |
| google/gemma-4-31b-it:free | Google | Yes |
| moonshotai/kimi-k2.6:free | Moonshot AI | No |
| minimax/minimax-m2.5:free | MiniMax | Yes |
| poolside/laguna-m.1:free | Poolside | No |
| liquid/lfm-2.5-1.2b-thinking:free | Liquid AI | No |
| z-ai/glm-4.5-air:free | Z-AI | No |

---

## 12. Complete Request-to-Answer Flow

This is the full end-to-end journey of a single chat message — from the user pressing Enter to seeing the answer:

```
User types: "What are the main plot types in Seaborn?"
Press Enter
        │
        ▼
[ChatPage.jsx — sendMessage()]
  Optimistically adds user message to UI
  POST /chat/ask {document_id:2, question:"...", model_id:"llama-3.3-70b"}
        │
        │  HTTP over localhost
        ▼
[FastAPI — chat.py — ask()]
  1. Bearer token verified (deps.py → security.py → decode_token)
  2. Document ownership verified (doc.user_id == current_user.id)
  3. Document status checked (must be "ready")
  4. Chat session created or found in SQLite
  5. Calls: chat_with_document(collection_name="doc_2_Seaborn...", question="...")
        │
        ▼
[rag_engine.py — chat_with_document()]
  Step A — retrieve()
    - Embed question → 384-dim vector using all-MiniLM-L6-v2
    - Query ChromaDB collection "doc_2_Seaborn..." for top 6 nearest chunks
    - Returns 6 chunks with text + page numbers + similarity scores

  Step B — _build_prompt()
    - Formats the 6 chunks with [Source N - Page X] labels
    - Appends the question
    - Returns a ~2000 token prompt string

  Step C — _call_openrouter()
    - Calls https://openrouter.ai/api/v1/chat/completions
    - Model: meta-llama/llama-3.3-70b-instruct:free
    - If 429 → auto-retry with next model
    - Returns answer string with [Source 1], [Source 2] citations
        │
        ▼
[chat.py — continued]
  6. Source summaries prepared (text_preview, page, score, item_type)
  7. User message saved to chat_messages table
  8. Assistant message + sources saved to chat_messages table
  9. Returns: {answer, sources, session_id, message_id, model_used}
        │
        │  HTTP response
        ▼
[ChatPage.jsx — sendMessage() continued]
  Adds assistant message to UI with:
    - Answer text rendered as-is
    - Sources list (expandable cards showing page/slide/score)
    - Model tag showing which LLM answered
  Auto-scrolls to bottom
```

---

## 13. Key Design Decisions

### Why background tasks for extraction?

Extraction of a large PDF with 100 pages + OCR can take 60–120 seconds. FastAPI's `BackgroundTasks` lets the HTTP response return immediately (`status: "processing"`) while the heavy work runs in a separate thread. The frontend polls every 3 seconds for status updates.

### Why ChromaDB over Pinecone / Weaviate?

ChromaDB runs **fully locally** with zero cloud setup — it just writes to a folder (`chroma_db/`). For a project that already runs locally, this keeps the stack simple and free. The persistent client means vectors survive server restarts.

### Why sentence-transformers/all-MiniLM-L6-v2?

- **Fast** — 384 dimensions (vs. 1536 for OpenAI embeddings)
- **Free** — no API calls, runs locally on CPU
- **Good quality** — consistently ranks top in semantic similarity benchmarks for its size
- **Same model for encode + query** — this is critical; the embedding space must be identical

### Why SQLite over PostgreSQL?

Single-file, zero-config database. For a demo/interview project with one or a few users, it's perfectly sufficient. The SQLAlchemy ORM means you can switch to PostgreSQL with a one-line change in `.env`.

### Why separate ChromaDB collection per document?

Each document gets its own collection (e.g. `doc_2_Seaborn...`). This means:
- Queries only search that document's vectors — no cross-document confusion
- Deleting a document cleanly removes all its vectors
- Two users uploading the same filename don't collide

### Why store sources in the chat_messages table?

The `sources` column stores the retrieved chunks as JSON alongside each assistant message. This lets you reload a past conversation and still see *exactly which parts of the document* were referenced — even if the document is later deleted.
