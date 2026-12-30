# PlantPulse Event Processing & Conflict Resolution Policy

## 1. Plant-Scoped Composite Identities

Event identifiers (`event_id`), asset identifiers (`asset_id`), and work order identifiers (`work_order_id`) are **scoped strictly by `plant_id`**.

- Composite Event Identity: `(plant_id, source_event_id)`
- Composite Asset Identity: `(plant_id, asset_code)`
- Composite Work Order Identity: `(plant_id, asset_id, work_order_code)`

An event `E01` or asset `P-17` in `NORTH` and `SOUTH` are independent entities unless explicitly linked by an administrator.

## 2. Validation & Atomic Ingestion

Before persistence, every incoming row (CSV, XLSX, JSON) is validated against:
- Non-empty `event_id`, `asset_id`, and `work_order_id`
- `type` strictly in `{"OPEN", "CLOSE"}`
- `occurred_at` and `received_at` formatted as UTC ISO-8601 timestamps at whole-second precision
- Non-negative arrival delay: `received_at >= occurred_at`
- Target plant consistency when `plant_id` is supplied in the payload

In strict atomic mode (`/api/v1/sites/{plant_id}/imports` or strict UI import), any validation error rejects the entire batch within a single database transaction so no partial state is persisted.

## 3. Deduplication & Conflict Quarantine

Every valid normalized row produces a deterministic SHA-256 `payload_hash` over `(plant_id, source_event_id, asset_code, work_order_code, event_type, occurred_at_utc, received_at_utc)`.

The `event_versions` table enforces a composite unique constraint on `(plant_id, source_event_id, payload_hash)`:

1. **Exact Duplicate (`EXACT_DUPLICATE`)**:
   - The `INSERT ... ON CONFLICT DO NOTHING` returns no row.
   - The raw ingestion record is preserved in `raw_events` for auditability and flagged in `data_quality_issues`.
   - Canonical metrics and work order lifecycles are never inflated, even under concurrent duplicate uploads.

2. **Conflicting Event Identifier (`CONFLICT` / `id_conflict`)**:
   - Same `(plant_id, source_event_id)` with a differing `payload_hash` inserts a new row into `event_versions`.
   - Both raw records and all versions are preserved immutably.
   - Neither payload silently overwrites the other; all versions of the conflicted `source_event_id` are quarantined from canonical aggregation (`CONFLICT_QUARANTINED`), the affected work order is marked `CONFLICT`, and a `CRITICAL` issue + alert is surfaced in the Data Quality Center.

## 4. Deterministic Ordering & Lifecycle Reconstruction

Unconflicted events are never assumed to arrive chronologically in source files:
- **Operational Replay Order**: `(occurred_at ASC, source_event_id ASCII ASC)`
- **Arrival Delay Telemetry**: `arrival_delay_seconds = received_at - occurred_at`
- **Out-of-Order Detection**: Any event whose `occurred_at` precedes the maximum `occurred_at` previously received in the plant stream is flagged `is_out_of_order = true`.

For each `(plant_id, asset_code, work_order_code)`, state starts `CLOSED`:
- `OPEN` when `CLOSED` → transitions to `OPEN` at `occurred_at`
- `OPEN` when `OPEN` → flagged `already_open` (`REPEATED_OPEN`), preserving the original `opened_at`
- `CLOSE` when `OPEN` → closes the active interval `[opened_at, closed_at)` and transitions to `CLOSED`
- `CLOSE` when `CLOSED` → flagged `not_open` (`UNMATCHED_CLOSE`), leaving the order `CLOSED`
- Reopening: a subsequent valid `OPEN` after `CLOSE` begins a new lifecycle interval tracked in `intervals_json`.

## 5. Point-in-Time Snapshot Replay

Snapshot reports freeze results at creation under a plant-scoped advisory lock (`pg_advisory_xact_lock`) for `(window_from, as_of, known_at)`:
1. Filter `event_versions` where `occurred_at <= as_of` and `received_at <= known_at`.
2. Events prior to `window_from` reconstruct initial open state.
3. For each asset with at least one visible unconflicted event, clip intervals to `[window_from, as_of)` (using `as_of` as temporary end for open work orders) and compute the non-overlapping interval union in whole seconds.
4. Persist ranked asset rows (`downtime_seconds DESC, asset_code ASC`) and issue rows (`event_id ASC`) before marking the report `PUBLISHED`.
