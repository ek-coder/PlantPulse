from functools import lru_cache
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    APP_NAME: str = "PlantPulse"
    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"

    DATABASE_URL: str = "postgresql+psycopg://plantpulse:plantpulse_dev_change_me@localhost:5432/plantpulse"

    JWT_SECRET_KEY: str = "dev-only-change-in-production-64-char-secret-key-plantpulse"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480
    CURSOR_SIGNING_SECRET: str = "dev-only-cursor-signing-secret-plantpulse"

    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000,http://localhost:8080"

    DEFAULT_EVENT_DELAY_THRESHOLD_SECONDS: int = 300
    DEFAULT_LONG_RUNNING_WO_HOURS: int = 24
    MAX_IMPORT_ROWS: int = 5000

    @property
    def cors_origins_list(self) -> List[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
