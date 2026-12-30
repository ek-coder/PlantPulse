# PlantPulse — Industrial Maintenance Intelligence Platform

**PlantPulse** is an enterprise industrial maintenance intelligence platform that transforms raw multi-plant maintenance event streams into auditable operational visibility, work order lifecycle analytics, data quality governance, and point-in-time reporting.

---

## Live Deployment

- **Web Application**: https://plantpulse-xcs5.onrender.com/
- **API Documentation (OpenAPI)**: https://plantpulse-xcs5.onrender.com/api/v1/docs
- **Health Check**: https://plantpulse-xcs5.onrender.com/api/v1/healthz
- **Demo Login Credentials**: See [Development Seed Accounts](#development-seed-accounts) below (Administrator, North Manager, North Viewer, South Manager, and Analyst accounts are pre-seeded on the live instance).

> **Note**: Hosted on Render's free tier; the first request after 15 minutes of inactivity may take ~30–45 seconds to wake.

---

## Core Capabilities

- **Centralized Multi-Plant Monitoring**: Plant-scoped isolation and cross-plant comparison across facilities (`NORTH`, `SOUTH`, and custom plants).
- **Deterministic Event Processing Engine**: Ingests CSV, XLSX, and JSON event feeds with column mapping, strict UTC whole-second validation, concurrent-safe exact deduplication, conflict quarantine, and out-of-order replay.
- **Work Order Lifecycle Reconstruction**: Rebuilds `OPEN → CLOSE` maintenance intervals (including re-openings), flags repeated openings (`already_open`) and unmatched closures (`not_open`), and calculates exact interval-union downtime.
- **Data Quality Center**: Transparent quality scoring, issue distribution analytics, and an auditable review/resolution workflow without mutating raw source payloads.
- **Operational Analytics & Point-in-Time Reports**: 10 real-data interactive visualizations plus immutable snapshot reports (`from`, `as_of`, `known_at` UTC cutoffs) with HMAC-signed server-side cursor pagination and CSV/PDF export.
- **Enterprise Security & RBAC**: JWT authentication, bcrypt password hashing, role-based access control (`admin`, `manager`, `analyst`, `viewer`), strict plant membership enforcement, and security audit logging.

---

## System Architecture

```mermaid
flowchart LR
    UI["React + TypeScript + Vite SPA"] -->|REST / JSON + JWT| API["FastAPI (/api/v1)"]
    API --> AUTH["RBAC & Plant Isolation"]
    API --> ING["Ingestion & Replay Engine"]
    API --> AN["Analytics & Report Snapshots"]
    ING -->|pg_advisory_xact_lock + ON CONFLICT| PG[(PostgreSQL 16)]
    AN -->|Point-in-Time Replay & Cursors| PG
```

---

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query, TanStack Table, Recharts, React Router, Framer Motion, Lucide Icons, Vitest + Testing Library
- **Backend**: Python 3.12, FastAPI, SQLAlchemy 2.0, Pydantic v2, Alembic, ReportLab, OpenPyXL, PyJWT, bcrypt, Pytest
- **Database & Infrastructure**: PostgreSQL 16, Docker, Docker Compose, Nginx

---

## Quick Start (Docker Compose)

1. **Configure environment variables**:
   ```bash
   cp .env.example .env
   # Update JWT_SECRET_KEY, CURSOR_SIGNING_SECRET, and POSTGRES_PASSWORD for non-local environments
   ```

2. **Start the full stack**:
   ```bash
   docker compose up -d --build
   ```

3. **Verify readiness**:
   - Web UI: `http://localhost:8080`
   - API Docs (OpenAPI): `http://localhost:8000/api/v1/docs`
   - Health check: `curl http://localhost:8000/api/v1/healthz`

Migrations (`alembic upgrade head`) and initial sample seeding run automatically when the backend starts.

---

## Local Development Setup

### 1. Database & Backend

```bash
docker compose up -d db
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

alembic upgrade head
python -m app.seed_cli
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Development Seed Accounts

The seed utility (`python -m app.seed_cli`) provisions the following role-scoped development accounts (never used in production deployments):

| Role | Email | Password | Plant Scope |
|---|---|---|---|
| Administrator | `admin@plantpulse.io` | `PlantPulse!Admin2026` | All Plants |
| North Manager | `north.manager@plantpulse.io` | `PlantPulse!NorthMgr2026` | North Plant (`NORTH`) |
| North Viewer | `north.viewer@plantpulse.io` | `PlantPulse!NorthView2026` | North Plant (`NORTH`, read-only) |
| South Manager | `south.manager@plantpulse.io` | `PlantPulse!SouthMgr2026` | South Plant (`SOUTH`) |
| Analyst | `analyst@plantpulse.io` | `PlantPulse!Analyst2026` | North & South Plants |

---

## API Overview (`/api/v1`)

| Domain | Endpoints |
|---|---|
| **Auth** | `POST /auth/login`, `POST /auth/logout`, `POST /auth/password-reset`, `GET /auth/me` |
| **Dashboard** | `GET /dashboard/overview`, `GET /dashboard/activity`, `GET /dashboard/plant-comparison`, `GET /dashboard/top-assets`, `GET /dashboard/recent-events` |
| **Plants** | `GET /plants`, `POST /plants`, `GET /plants/{id}`, `PATCH /plants/{id}` (plus `/sites` aliases) |
| **Assets** | `GET /assets`, `POST /assets`, `GET /assets/{id}`, `PATCH /assets/{id}`, `GET /assets/{id}/timeline` |
| **Work Orders** | `GET /work-orders`, `GET /work-orders/{id}`, `GET /work-orders/{id}/events` |
| **Events** | `GET /events`, `GET /events/{id}`, `GET /events/{id}/related` |
| **Imports** | `POST /imports/preview`, `POST /imports/validate`, `POST /imports/execute`, `POST /sites/{id}/imports`, `GET /imports`, `GET /imports/{id}`, `GET /imports/{id}/errors` |
| **Analytics** | `GET /analytics/event-volume`, `work-order-status`, `plant-comparison`, `asset-ranking`, `duration-distribution`, `event-delay`, `activity-heatmap`, `data-quality-trend`, `lifecycle-funnel`, `asset-timeline` |
| **Data Quality** | `GET /data-quality/summary`, `GET /data-quality/issues`, `PATCH /data-quality/issues/{id}`, `GET /data-quality/issues/export` |
| **Alerts & Search** | `GET /alerts`, `GET /alerts/insights`, `PATCH /alerts/{id}/read`, `PATCH /alerts/{id}/acknowledge`, `GET /search` |
| **Reports** | `GET /reports`, `POST /reports/generate`, `POST /sites/{id}/reports`, `GET /reports/{id}`, `GET /reports/{id}/assets`, `GET /reports/{id}/issues`, `GET /reports/{id}/export` |
| **System** | `GET /settings`, `PATCH /settings`, `GET /users`, `POST /users`, `PATCH /users/{id}`, `GET /audit-logs`, `GET /healthz` |

---

## Event Processing & Data Quality Policy

See [Event Processing & Conflict Resolution Policy](docs/EVENT_PROCESSING_POLICY.md) for detailed rules on:
- Plant-scoped composite identities (`plant_id + source_event_id`)
- Concurrent duplicate suppression via PostgreSQL `ON CONFLICT DO NOTHING`
- Conflicting payload quarantine (`id_conflict`)
- Out-of-order replay and interval-union downtime calculation
- Immutable point-in-time report snapshots with signed opaque cursors

---

## Testing

### Backend Tests (Pytest + PostgreSQL)

```bash
cd backend
.venv/bin/pytest -v
```

Covers historical replay verification, immutable cursor pagination, atomic import rollback, simultaneous duplicate uploads, plant isolation / RBAC authorization, and analytics endpoints.

### Frontend Tests (Vitest + Testing Library)

```bash
cd frontend
npm test
```

Covers login UX, navigation, TanStack Table sorting/pagination, search filtering, loading/error states, and dashboard KPI rendering.

---

## Free Cloud Deployment (Render + Neon PostgreSQL)

PlantPulse includes a multi-stage root [Dockerfile](Dockerfile) and a [render.yaml](render.yaml) Blueprint that bundle the React SPA and FastAPI API into a single free web service connected to a free Neon PostgreSQL database (no credit card required):

1. Copy your PostgreSQL connection URI from **Neon Console → `plantpulse` → Connection Details**.
2. In **Render Dashboard → New → Blueprint**, connect `ek-coder/PlantPulse`.
3. Paste your Neon connection string when prompted for `DATABASE_URL` (`JWT_SECRET_KEY` and `CURSOR_SIGNING_SECRET` are auto-generated).
4. Once live, open `https://<your-service>.onrender.com` and `/api/v1/healthz`.

---

## Deployment & Operations Runbook

- **Health & Readiness**: Monitor `/api/v1/healthz` (verifies API process + PostgreSQL connectivity).
- **Zero-Data-Loss Upgrades**: Persistent volume `plantpulse_pgdata` preserves all raw event history, event versions, audit logs, and immutable report snapshots across container restarts and image upgrades.
- **Rollback**: If a release fails readiness checks, redeploy the previous container tag while keeping `plantpulse_pgdata` mounted; schema migrations are versioned with Alembic.
- **Known Limitations**:
  - In-memory sliding-window rate limiting runs per backend worker process; multi-replica deployments should front with a shared gateway or Redis limiter.
  - Large file imports (>5,000 rows) should be split or routed to an external worker queue if ingesting multi-megabyte historical archives.
