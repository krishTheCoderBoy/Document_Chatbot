from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pathlib import Path

from .db.database import init_db
from .routers import auth, documents, chat
from .routers import chat_v2, knowledge_base, notes

app = FastAPI(
    title="DocRAG API",
    description="AI Document Workspace — upload, embed, and chat with documents",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Original routers (backward compat)
app.include_router(auth.router)
app.include_router(documents.router)
app.include_router(chat.router)

# New workspace routers
app.include_router(chat_v2.router)
app.include_router(knowledge_base.router)
app.include_router(notes.router)


@app.on_event("startup")
def on_startup():
    init_db()


@app.get("/health")
def health():
    return {"status": "ok", "version": "2.0.0"}
