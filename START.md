# DocRAG — Quick Start

## Prerequisites
- Python 3.10+
- Node.js 18+

---

## 1. Backend Setup

Open a terminal and run:

```bash
cd rag_app/backend

# Create & activate venv
python -m venv venv
venv\Scripts\activate

# Install all dependencies (includes extraction libs)
pip install -r requirements.txt
pip install pymupdf pdfplumber python-docx openpyxl python-pptx pandas numpy Pillow opencv-python-headless easyocr langchain-core

# Configure environment
copy .env.example .env
```

Then open `.env` and fill in your API key:

```
OPENROUTER_API_KEY=your_key_here
```

Start the server:

```bash
python run.py
# API: http://localhost:8000
# Swagger: http://localhost:8000/docs
```

---

## 2. Frontend Setup

Open a **second terminal** and run:

```bash
cd rag_app/frontend

npm install
npm run dev
# App: http://localhost:5173
```

---

## 3. Usage

1. Open **http://localhost:5173**
2. **Sign up** with a username, email, and password
3. Go to **Documents** → upload any file (PDF, Word, Excel, PPT, CSV, image…)
4. Wait for status to show **Ready** (extraction + embedding runs in the background)
5. Click **Chat** next to the document
6. Ask questions — answers include **source citations** (page / slide / sheet)

---

## Architecture

```
Frontend (React + Vite)          Backend (FastAPI)
  AuthPage  ──────────────────►  POST /auth/signup
  DocumentsPage  ─────────────►  POST /documents/upload
                                   └─ app/extraction.py (background)
                                   └─ ChromaDB ingest
  ChatPage  ──────────────────►  POST /chat/ask
                                   └─ ChromaDB retrieval
                                   └─ LLM (OpenRouter)
```

## File structure

```
rag_app/
├── backend/
│   ├── app/
│   │   ├── main.py              FastAPI app
│   │   ├── extraction.py        Document extraction (PDF/DOCX/XLSX/…)
│   │   ├── core/
│   │   │   ├── config.py        Settings (pydantic-settings)
│   │   │   ├── security.py      JWT + bcrypt
│   │   │   ├── deps.py          Auth dependency
│   │   │   └── rag_engine.py    ChromaDB + embeddings + LLM
│   │   ├── db/
│   │   │   └── database.py      SQLAlchemy models (SQLite)
│   │   └── routers/
│   │       ├── auth.py          /auth/signup, /auth/login
│   │       ├── documents.py     /documents/upload, list, delete
│   │       └── chat.py          /chat/ask, sessions, messages
│   ├── requirements.txt
│   ├── .env.example
│   └── run.py
└── frontend/
    └── src/
        ├── App.jsx              Routes + layout
        ├── context/AuthContext  JWT state
        ├── api/client.js        Axios instance
        ├── pages/
        │   ├── AuthPage.jsx     Login / Signup
        │   ├── DocumentsPage    Upload + status
        │   └── ChatPage.jsx     RAG chat + sources
        └── components/Sidebar  Navigation
```
