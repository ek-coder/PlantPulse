from collections import defaultdict
from contextlib import asynccontextmanager
import logging
from pathlib import Path
import time

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.v1 import (
    alerts,
    analytics,
    assets,
    auth,
    dashboard,
    data_quality,
    events,
    imports,
    plants,
    reports,
    system,
    work_orders,
)
from app.core.config import get_settings
from app.core.database import SessionLocal
from app.core.logging import setup_logging
from app.models.entities import Plant
from app.services.seed import seed_initial_data

settings = get_settings()
setup_logging(settings.LOG_LEVEL)
logger = logging.getLogger("plantpulse.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    db = SessionLocal()
    try:
        if db.query(Plant).count() == 0:
            logger.info("No plants detected on startup; running initial seed.")
            seed_initial_data(db, load_sample_events=True)
    except Exception as exc:
        logger.warning(f"Startup seed check skipped or deferred: {exc}")
    finally:
        db.close()
    yield


app = FastAPI(
    title="PlantPulse API",
    description="Industrial Maintenance Intelligence Platform REST API",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/v1/docs",
    openapi_url="/api/v1/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Simple in-memory sliding-window rate limiter per client IP
_rate_buckets = defaultdict(list)
RATE_LIMIT_WINDOW = 60
RATE_LIMIT_MAX_REQUESTS = 600


@app.middleware("http")
async def rate_limit_and_security_headers(request: Request, call_next):
    client_ip = request.client.host if request.client else "unknown"
    now = time.time()
    bucket = _rate_buckets[client_ip]
    cutoff = now - RATE_LIMIT_WINDOW
    while bucket and bucket[0] < cutoff:
        bucket.pop(0)
    if len(bucket) >= RATE_LIMIT_MAX_REQUESTS:
        return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded. Please retry shortly."})
    bucket.append(now)

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.get("/healthz")
def root_healthz():
    return system.healthz()


API_PREFIX = "/api/v1"
app.include_router(auth.router, prefix=API_PREFIX)
app.include_router(dashboard.router, prefix=API_PREFIX)
app.include_router(plants.router, prefix=API_PREFIX)
app.include_router(assets.router, prefix=API_PREFIX)
app.include_router(work_orders.router, prefix=API_PREFIX)
app.include_router(events.router, prefix=API_PREFIX)
app.include_router(imports.router, prefix=API_PREFIX)
app.include_router(analytics.router, prefix=API_PREFIX)
app.include_router(data_quality.router, prefix=API_PREFIX)
app.include_router(alerts.router, prefix=API_PREFIX)
app.include_router(reports.router, prefix=API_PREFIX)
app.include_router(system.router, prefix=API_PREFIX)

# Optional single-container SPA static serving (used when frontend/dist is bundled into /app/static)
STATIC_DIR = Path(__file__).resolve().parents[1] / "static"
if STATIC_DIR.exists() and (STATIC_DIR / "index.html").exists():
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="static-assets")

    @app.get("/favicon.svg", include_in_schema=False)
    def serve_favicon():
        fav = STATIC_DIR / "favicon.svg"
        if fav.exists():
            return FileResponse(str(fav))
        raise HTTPException(status_code=404, detail="Not found")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(status_code=404, detail="Not found")
        candidate = STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(STATIC_DIR / "index.html"))
