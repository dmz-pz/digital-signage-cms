import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent

# Cargar .env desde la raíz del repositorio (o backend/.env si existiera)
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv(BASE_DIR / ".env")


class Settings:
    POSTGRES_USER: str = os.getenv("POSTGRES_USER", "signage_admin")
    POSTGRES_PASSWORD: str = os.getenv("POSTGRES_PASSWORD", "signage_secret_2026")
    POSTGRES_DB: str = os.getenv("POSTGRES_DB", "digital_signage_cms")
    POSTGRES_HOST: str = os.getenv("POSTGRES_HOST", "127.0.0.1")
    POSTGRES_PORT: str = os.getenv("POSTGRES_PORT", "5433")

    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        f"postgresql+psycopg://{POSTGRES_USER}:{POSTGRES_PASSWORD}@{POSTGRES_HOST}:{POSTGRES_PORT}/{POSTGRES_DB}",
    )

    CMS_HOST: str = os.getenv("CMS_HOST", "0.0.0.0")
    CMS_PORT: int = int(os.getenv("CMS_PORT", "5030"))
    PUBLIC_BASE_URL: str = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")

    _raw_media_dir: str = os.getenv("MEDIA_STORAGE_DIR", "storage/media")
    MEDIA_STORAGE_PATH: Path = (
        Path(_raw_media_dir)
        if Path(_raw_media_dir).is_absolute()
        else (BASE_DIR / _raw_media_dir).resolve()
    )

    MAX_UPLOAD_SIZE_BYTES: int = int(os.getenv("MAX_UPLOAD_SIZE_MB", "250")) * 1024 * 1024
    CORS_ORIGINS: list[str] = [
        origin.strip()
        for origin in os.getenv("CORS_ORIGINS", "*").split(",")
        if origin.strip()
    ]


settings = Settings()
settings.MEDIA_STORAGE_PATH.mkdir(parents=True, exist_ok=True)
