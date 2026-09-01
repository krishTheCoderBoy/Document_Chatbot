from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class ModelInfo:
    def __init__(self, provider: str, model_id: str, label: str, multimodal: bool = False):
        self.provider = provider
        self.model_id = model_id
        self.label = label
        self.multimodal = multimodal

    def dict(self):
        return {
            "provider": self.provider,
            "model_id": self.model_id,
            "label": self.label,
            "multimodal": self.multimodal,
        }


AVAILABLE_MODELS: List[ModelInfo] = [
    ModelInfo("openrouter", "openrouter/free", "OpenRouter Free Router", multimodal=False),
    ModelInfo("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free", "Nemotron Ultra 550B (NVIDIA)", multimodal=False),
    ModelInfo("openrouter", "poolside/laguna-m.1:free", "Laguna M.1 (Poolside)", multimodal=False),
    ModelInfo("openrouter", "poolside/laguna-xs.2:free", "Laguna XS.2 (Poolside)", multimodal=False),
    ModelInfo("openrouter", "openai/gpt-oss-120b:free", "GPT OSS 120B (OpenAI)", multimodal=False),
]

DEFAULT_MODEL = AVAILABLE_MODELS[0]  # openrouter/free
_BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_BACKEND_DIR / ".env",
        extra="ignore",
    )

    SECRET_KEY: str = "change-me-in-production-use-a-long-random-string"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24

    # Fernet key for encrypting user-supplied BYOK API credentials at rest.
    # If left empty, an ephemeral key is generated at startup (see main.py).
    ENCRYPTION_KEY: str = ""

    DATABASE_URL: str = "sqlite:///./rag_app.db"
    CHROMA_PERSIST_DIR: str = "./chroma_db"
    UPLOAD_DIR: str = "./uploads"

    OPENROUTER_API_KEY: str = ""

    LLM_PROVIDER: str = DEFAULT_MODEL.provider
    LLM_MODEL: str = DEFAULT_MODEL.model_id

    EMBEDDING_MODEL: str = "sentence-transformers/all-MiniLM-L6-v2"

    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = ""


settings = Settings()

Path(settings.CHROMA_PERSIST_DIR).mkdir(parents=True, exist_ok=True)
Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
