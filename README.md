# Document Chatbot

> Ask questions about your documents using retrieval-augmented generation (RAG).

Document Chatbot is a full-stack AI application that turns uploaded documents into a searchable knowledge base and lets users interact with that knowledge through a conversational interface.

## ✨ What it does

- 📄 Upload and process documents
- 🔎 Generate semantic embeddings for document content
- 🧠 Retrieve relevant context for each question
- 💬 Answer questions using an LLM with retrieved context
- 🗂️ Maintain document-aware conversations
- 🔐 Backend authentication and protected APIs
- 🔌 Support multiple LLM providers through an OpenAI-compatible integration and provider-specific SDKs

## 🏗️ Architecture

```text
                 ┌─────────────────────┐
                 │   React Frontend    │
                 │  Upload + Chat UI   │
                 └──────────┬──────────┘
                            │ HTTP
                            ▼
                 ┌─────────────────────┐
                 │    FastAPI Backend  │
                 │ Auth + RAG workflow │
                 └──────────┬──────────┘
                            │
              ┌─────────────┼─────────────┐
              ▼             ▼             ▼
        Document       Embeddings     LLM Provider
        Extraction     + ChromaDB    OpenAI / other
              │             │             │
              └─────────────┼─────────────┘
                            ▼
                    Context + Answer
```

## 🛠️ Tech Stack

**Frontend**
- React
- Modern JavaScript/TypeScript tooling

**Backend**
- Python
- FastAPI
- Uvicorn
- Pydantic Settings
- SQLAlchemy

**AI / RAG**
- ChromaDB
- Sentence Transformers
- OpenAI-compatible SDK
- Anthropic SDK
- Google Generative AI SDK

**Document Processing**
- PDF and office-document extraction tooling
- Python data/document processing ecosystem

**Security**
- JWT authentication
- Passlib/bcrypt
- Cryptography

## 📁 Project Structure

```text
Document_Chatbot/
├── backend/
│   ├── app/
│   ├── requirements.txt
│   └── run.py
├── frontend/
├── DOCUMENTATION.md
├── START.md
└── README.md
```

## 🚀 Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/krishTheCoderBoy/Document_Chatbot.git
cd Document_Chatbot
```

### 2. Backend

```bash
cd backend
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS/Linux
source .venv/bin/activate

pip install -r requirements.txt
```

Copy the environment template:

```bash
cp .env.example .env
```

Configure the required authentication, database, embedding, and LLM settings in `.env`.

### 3. Run the backend

Use the project's `run.py` entry point or the documented FastAPI/Uvicorn command.

### 4. Run the frontend

```bash
cd frontend
npm install
npm run dev
```

For the detailed setup and implementation notes, see [`START.md`](START.md) and [`DOCUMENTATION.md`](DOCUMENTATION.md).

## 🧠 RAG Flow

```text
Document
   ↓
Extraction
   ↓
Chunking
   ↓
Embedding Model
   ↓
ChromaDB
   ↓
User Question
   ↓
Semantic Retrieval
   ↓
Relevant Context
   ↓
LLM
   ↓
Grounded Answer
```

## 🎯 Why this project matters

This project demonstrates the core building blocks behind production-style document intelligence systems: document ingestion, semantic retrieval, vector search, authentication, API design, and LLM-powered generation.

## 📚 Documentation

- [`START.md`](START.md) — quick-start guide
- [`DOCUMENTATION.md`](DOCUMENTATION.md) — detailed technical documentation

---

Built by **Krishnendu Dey** while exploring practical GenAI and RAG systems.
