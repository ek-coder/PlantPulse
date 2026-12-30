from collections import defaultdict
from contextlib import asynccontextmanager
import logging
import time

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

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

# Simple in-memory sliding-window rate limiter per client IP (safe for production bursts)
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
