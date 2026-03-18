"""
Configuration for Spatial Views Backend
"""
from pydantic_settings import BaseSettings
from functools import lru_cache


class Settings(BaseSettings):
    """Application settings loaded from environment"""

    # Database
    database_url: str = "postgresql://spatial:spatial@localhost:5432/spatial_views"

    # API
    api_prefix: str = "/api/v1"
    debug: bool = True

    # Server
    port: int = 8001  # Avoid conflict with agiagent-router on 8000

    # CORS
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:3003"]

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


@lru_cache()
def get_settings() -> Settings:
    return Settings()
