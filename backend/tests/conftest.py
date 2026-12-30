import os
from pathlib import Path
import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.engine.url import make_url
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.core.database import Base, get_db
from app.main import app
from app.services.seed import seed_initial_data

settings = get_settings()


def _resolve_test_db_url() -> str:
    if os.getenv("TEST_DATABASE_URL"):
        return os.environ["TEST_DATABASE_URL"]
    url = make_url(settings.DATABASE_URL)
    test_db_name = f"{url.database}_test" if url.database else "plantpulse_test"
    # Ensure dedicated test database exists without affecting the primary workspace DB
    admin_url = url.set(database="postgres").render_as_string(hide_password=False).replace("+psycopg", "")
    with psycopg.connect(admin_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (test_db_name,))
            if not cur.fetchone():
                cur.execute(f'CREATE DATABASE "{test_db_name}"')
    return url.set(database=test_db_name).render_as_string(hide_password=False)


TEST_DB_URL = _resolve_test_db_url()

engine = create_engine(TEST_DB_URL, pool_pre_ping=True, future=True)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


@pytest.fixture(scope="function")
def db_session():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        seed_initial_data(db, load_sample_events=False)
        yield db
    finally:
        db.close()


@pytest.fixture(scope="function")
def client(db_session):
    def _override_get_db():
        req_db = TestingSessionLocal()
        try:
            yield req_db
        finally:
            req_db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture(scope="session")
def sample_files():
    sample_dir = Path(__file__).resolve().parents[2] / "sample-data"
    return {
        "north": sample_dir / "north-plant-events.csv",
        "south": sample_dir / "south-plant-events.csv",
    }
