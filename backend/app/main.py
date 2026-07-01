import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pathlib import Path

from .core.config import settings
from .db.database import init_db
from .routers import auth, documents, chat
from .routers import chat_v2, knowledge_base, notes, admin, providers

log = logging.getLogger(__name__)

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
app.include_router(admin.router)
app.include_router(providers.router)


@app.on_event("startup")
def on_startup():
    init_db()

    from cryptography.fernet import Fernet
    if not settings.ENCRYPTION_KEY:
        settings.ENCRYPTION_KEY = Fernet.generate_key().decode()
        log.warning(
            "ENCRYPTION_KEY not set — generated an ephemeral key. Any BYOK API keys added "
            "before a restart become undecryptable after restart. Set ENCRYPTION_KEY in .env "
            "for persistence."
        )
    else:
        Fernet(settings.ENCRYPTION_KEY.encode())  # raises ValueError if malformed — fail fast


@app.get("/health")
def health():
    return {"status": "ok", "version": "2.0.0"}
