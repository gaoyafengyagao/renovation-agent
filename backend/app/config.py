from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
UPLOAD_DIR = DATA_DIR / "uploads"


class Settings(BaseSettings):
    app_name: str = "智装管家 Renovation Agent API"
    database_url: str = f"sqlite:///{(DATA_DIR / 'renovation.db').as_posix()}"
    upload_dir: Path = UPLOAD_DIR
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]

    # Auth, security & daily push scheduler
    app_access_passcode: str = ""
    auth_secret: str = ""
    daily_alert_hour: int = 9
    daily_alert_minute: int = 0
    allow_local_ai_base_url: bool = False
    max_upload_size_mb: int = 30

    # Default AI configuration (can be overridden per project in Settings UI)
    ai_provider: str = "demo"  # "gemini" | "openai_compatible" | "demo"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    openai_base_url: str = "https://api.openai.com/v1"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
DATA_DIR.mkdir(parents=True, exist_ok=True)
settings.upload_dir.mkdir(parents=True, exist_ok=True)
