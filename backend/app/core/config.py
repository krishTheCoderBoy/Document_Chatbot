from pydantic_settings import BaseSettings
from pathlib import Path
from typing import List


class ModelInfo:
    def __init__(self, provider: str, model_id: str, label: str, multimodal: bool = False):
        self.provider   = provider
        self.model_id   = model_id
        self.label      = label
        self.multimodal = multimodal

    def dict(self):
        return {
            "provider":   self.provider,
            "model_id":   self.model_id,
            "label":      self.label,
            "multimodal": self.multimodal,
        }


AVAILABLE_MODELS: List[ModelInfo] = [
    # ── Local Ollama models (served at LOCAL_LLM_URL) ──
    ModelInfo("local", "llama3.1:8b",     "Llama 3.1 8B (Local)",      multimodal=False),
    ModelInfo("local", "qwen3:30b",       "Qwen3 30B (Local)",         multimodal=False),
    ModelInfo("local", "gemma3:27b",      "Gemma 3 27B (Local)",       multimodal=False),
    ModelInfo("local", "deepseek-r1:14b", "DeepSeek R1 14B (Local)",   multimodal=False),
    # ── OpenRouter cloud models ──
    ModelInfo("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free", "Nemotron Ultra 550B (NVIDIA)", multimodal=False),
    ModelInfo("openrouter", "poolside/laguna-m.1:free",               "Laguna M.1 (Poolside)",        multimodal=False),
    ModelInfo("openrouter", "poolside/laguna-xs.2:free",              "Laguna XS.2 (Poolside)",       multimodal=False),
    ModelInfo("openrouter", "openai/gpt-oss-120b:free",               "GPT OSS 120B (OpenAI)",        multimodal=False),
]

DEFAULT_MODEL = AVAILABLE_MODELS[0]  # llama3.1:8b local


class Settings(BaseSettings):
    SECRET_KEY: str = "change-me-in-production-use-a-long-random-string"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24

    # Fernet key for encrypting user-supplied BYOK API credentials at rest.
    # If left empty, an ephemeral key is generated at startup (see main.py) —
    # fine for dev, but any stored keys become undecryptable after a restart.
    # Set a persistent value in .env for production: Fernet.generate_key().decode()
    ENCRYPTION_KEY: str = ""

    DATABASE_URL: str = "sqlite:///./rag_app.db"
    CHROMA_PERSIST_DIR: str = "./chroma_db"
    UPLOAD_DIR: str = "./uploads"

    OPENROUTER_API_KEY: str = ""

    # Local LLM server (e.g. LM Studio / vLLM / Ollama on local network).
    # If set, every LLM call tries this first; OpenRouter is the fallback.
    LOCAL_LLM_URL: str = "http://192.168.11.97"
    # Model name to send to the local server (OpenAI-compatible /v1/chat/completions)
    LOCAL_LLM_MODEL: str = "local-model"

    # Default model is always the first entry in AVAILABLE_MODELS — not configurable via .env
    LLM_PROVIDER: str = DEFAULT_MODEL.provider
    LLM_MODEL: str    = DEFAULT_MODEL.model_id

    EMBEDDING_MODEL: str = "sentence-transformers/all-MiniLM-L6-v2"

    # SMTP — OTP email delivery
    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()

Path(settings.CHROMA_PERSIST_DIR).mkdir(parents=True, exist_ok=True)
Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
