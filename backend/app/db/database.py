from sqlalchemy import create_engine, Column, Integer, String, DateTime, Text, Boolean, ForeignKey
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker
from datetime import datetime, timezone
from ..core.config import settings

engine = create_engine(
    settings.DATABASE_URL,
    connect_args={"check_same_thread": False},  # SQLite only
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    username = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    is_active = Column(Boolean, default=True)
    is_admin = Column(Boolean, default=False)
    full_name = Column(String, nullable=True)
    avatar_url = Column(String, nullable=True)
    language = Column(String, default="en")
    theme = Column(String, default="default")          # 'light' | 'dark' | 'default' (system)
    accent_color = Column(String, default="default")   # 'default' | 'blue' | 'green' | 'rose' | 'amber' | 'slate'
    notifications_enabled = Column(Boolean, default=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class Document(Base):
    __tablename__ = "documents"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False)
    filename = Column(String, nullable=False)
    original_name = Column(String, nullable=False)
    file_format = Column(String)
    total_chunks = Column(Integer, default=0)
    collection_name = Column(String)
    status = Column(String, default="processing")  # processing | ready | error
    error_msg = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class KnowledgeBase(Base):
    __tablename__ = "knowledge_bases"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False)
    name = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    # Merged ChromaDB collection name for this KB
    collection_name = Column(String, nullable=True)
    total_chunks = Column(Integer, default=0)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class KnowledgeBaseDocument(Base):
    __tablename__ = "knowledge_base_documents"
    id = Column(Integer, primary_key=True, index=True)
    knowledge_base_id = Column(Integer, nullable=False)
    document_id = Column(Integer, nullable=False)
    added_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class Chat(Base):
    """Replaces ChatSession with richer context tracking."""
    __tablename__ = "chats"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False)
    title = Column(String, default="New Chat")
    # JSON list of document IDs currently attached to this chat
    document_ids = Column(Text, default="[]")
    knowledge_base_id = Column(Integer, nullable=True)
    reference_chat_id = Column(Integer, nullable=True)
    is_archived = Column(Boolean, default=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


# Keep old ChatSession for backward compat during transition
class ChatSession(Base):
    __tablename__ = "chat_sessions"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False)
    document_id = Column(Integer, nullable=False)
    title = Column(String, default="New Chat")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class Message(Base):
    """Chat messages for the new chat system."""
    __tablename__ = "messages"
    id = Column(Integer, primary_key=True, index=True)
    chat_id = Column(Integer, nullable=False)
    role = Column(String, nullable=False)  # user | assistant
    content = Column(Text, nullable=False)
    # JSON: {model_used, context_type, items:[...sources]}
    metadata_json = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class MessageFeedback(Base):
    """User like/dislike on an assistant message."""
    __tablename__ = "message_feedback"
    id = Column(Integer, primary_key=True, index=True)
    # Works for both old (chat_messages) and new (messages) tables.
    # source: "new" | "old"
    message_id = Column(Integer, nullable=False)
    source = Column(String, nullable=False, default="new")
    user_id = Column(Integer, nullable=False)
    vote = Column(String, nullable=False)   # "up" | "down"
    model_used = Column(String, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, nullable=False)
    role = Column(String, nullable=False)
    content = Column(Text, nullable=False)
    sources = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class Note(Base):
    __tablename__ = "notes"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False)
    title = Column(String, nullable=False, default="Untitled Note")
    content = Column(Text, nullable=False)
    # AI_GENERATED | USER_CREATED | FROM_EXISTING_NOTES
    source_type = Column(String, nullable=False, default="USER_CREATED")
    embedding_id = Column(String, nullable=True)
    source_chat_id = Column(Integer, nullable=True)
    source_message_id = Column(Integer, nullable=True)
    # JSON list of note IDs used as source (for FROM_EXISTING_NOTES)
    source_note_ids = Column(Text, nullable=True, default="[]")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class ChatContext(Base):
    """Tracks what context types are active in a chat (screenshot, kb, doc, etc.)."""
    __tablename__ = "chat_context"
    id = Column(Integer, primary_key=True, index=True)
    chat_id = Column(Integer, nullable=False)
    # document | knowledge_base | notes | screenshot | reference_chat
    context_type = Column(String, nullable=False)
    document_id = Column(Integer, nullable=True)
    knowledge_base_id = Column(Integer, nullable=True)
    reference_chat_id = Column(Integer, nullable=True)
    # For screenshot: path on disk
    screenshot_path = Column(String, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class UserAPIKey(Base):
    """A user's own BYOK provider credentials — encrypted at rest, scoped to user_id."""
    __tablename__ = "user_api_keys"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False, index=True)
    provider = Column(String, nullable=False)          # openai|azure_openai|anthropic|gemini|bedrock|openrouter|custom
    label = Column(String, nullable=False)              # user-given "Provider Name"
    encrypted_api_key = Column(Text, nullable=False)    # Fernet token (IAM access key id for bedrock)
    encrypted_secret_key = Column(Text, nullable=True)  # Fernet token (bedrock secret access key)
    base_url = Column(String, nullable=True)            # custom/self-hosted, azure endpoint
    model_name = Column(String, nullable=False)          # default model id to use with this key
    organization_id = Column(String, nullable=True)      # OpenAI org
    deployment_name = Column(String, nullable=True)      # Azure deployment name
    region = Column(String, nullable=True)               # Azure/Bedrock region
    api_version = Column(String, nullable=True)          # Azure api-version
    is_active = Column(Boolean, default=True)
    last_tested_at = Column(DateTime, nullable=True)
    last_test_status = Column(String, nullable=True)    # "success" | "failed"
    last_test_message = Column(Text, nullable=True)
    last_used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class APIUsageLog(Base):
    """Basic usage logging per BYOK request — not a full cost-tracking dashboard."""
    __tablename__ = "api_usage_logs"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, nullable=False, index=True)
    user_api_key_id = Column(Integer, nullable=True)   # the UserAPIKey used
    provider = Column(String, nullable=False)
    model = Column(String, nullable=False)
    chat_id = Column(Integer, nullable=True)
    message_id = Column(Integer, nullable=True)
    prompt_tokens = Column(Integer, nullable=True)
    completion_tokens = Column(Integer, nullable=True)
    status = Column(String, nullable=False, default="success")  # success|error
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _apply_migrations():
    """
    Lightweight column migrations for SQLite.
    SQLAlchemy's create_all adds missing tables but never adds columns to
    existing tables.  We handle that here with raw ALTER TABLE statements
    that are safe to run repeatedly (they catch the 'duplicate column' error).
    Add a new entry whenever a column is added to an existing model.
    """
    migrations = [
        # table_name, column_name, column_definition
        ("knowledge_bases", "updated_at",              "DATETIME"),
        ("notes",           "source_type",             "VARCHAR DEFAULT 'USER_CREATED'"),
        ("notes",           "source_note_ids",         "TEXT DEFAULT '[]'"),
        # User profile & role columns
        ("users",           "is_admin",                "BOOLEAN DEFAULT 0"),
        ("users",           "full_name",               "VARCHAR"),
        ("users",           "avatar_url",              "VARCHAR"),
        ("users",           "language",                "VARCHAR DEFAULT 'en'"),
        ("users",           "theme",                   "VARCHAR DEFAULT 'default'"),
        ("users",           "accent_color",            "VARCHAR DEFAULT 'default'"),
        ("users",           "notifications_enabled",   "BOOLEAN DEFAULT 1"),
        # Chat archive
        ("chats",           "is_archived",             "BOOLEAN DEFAULT 0"),
        # message_feedback table is created by create_all; no column patches needed
    ]
    with engine.connect() as conn:
        for table, column, definition in migrations:
            try:
                conn.execute(
                    __import__("sqlalchemy").text(
                        f"ALTER TABLE {table} ADD COLUMN {column} {definition}"
                    )
                )
                conn.commit()
            except Exception:
                # Column already exists — safe to ignore
                pass


def init_db():
    Base.metadata.create_all(bind=engine)
    _apply_migrations()
