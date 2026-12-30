import logging
from collections import defaultdict
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple
import uuid

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.models.entities import (
    Alert,
    Asset,
    CanonicalEvent,
    DataQualityIssue,
    EventVersion,
    ImportBatch,
    Plant,
    RawEvent,
    User,
    WorkOrder,
    WorkspaceSetting,
)
from app.processing.parser import ParsedRowResult, validate_and_normalize_rows
from app.processing.replay import ReplayInputEvent, run_deterministic_replay

logger = logging.getLogger("plantpulse.ingestion")


def get_workspace_settings(db: Session) -> WorkspaceSetting:
    settings = db.query(WorkspaceSetting).first()
    if not settings:
        settings = WorkspaceSetting()
        db.add(settings)
        db.flush()
    return settings


def rebuild_plant_state(db: Session, plant: Plant, delay_threshold_seconds: int = 300, long_running_hours: int = 24) -> None:
    """
    Rebuilds canonical_events, assets, work_orders, data_quality_issues, and rule-based alerts
    for a single plant from all preserved EventVersions and RawEvents.
    Must be called inside a transaction holding pg_advisory_xact_lock for the plant.
    """
    versions_rows = (
        db.query(EventVersion)
        .filter(EventVersion.plant_id == plant.id)
        .order_by(EventVersion.occurred_at.asc(), EventVersion.source_event_id.asc())
        .all()
    )

    replay_inputs = [
        ReplayInputEvent(
            source_event_id=v.source_event_id,
            asset_code=v.asset_code,
            work_order_code=v.work_order_code,
            event_type=v.event_type,
            occurred_at=v.occurred_at,
            received_at=v.received_at,
            payload_hash=v.payload_hash,
            first_raw_event_id=str(v.first_raw_event_id) if v.first_raw_event_id else None,
        )
        for v in versions_rows
    ]

    replay = run_deterministic_replay(
        versions=replay_inputs,
        window_from=None,
        as_of=None,
        known_at=None,
        delay_threshold_seconds=delay_threshold_seconds,
    )

    # 1. Upsert Assets for all assets seen in versions (even if only conflicted)
    all_asset_codes = sorted({v.asset_code for v in versions_rows})
    existing_assets = {
        a.asset_code: a
        for a in db.query(Asset).filter(Asset.plant_id == plant.id).all()
    }
    asset_map: Dict[str, Asset] = dict(existing_assets)
    for code in all_asset_codes:
        if code not in asset_map:
            asset = Asset(
                plant_id=plant.id,
                asset_code=code,
                name=f"Equipment {code}",
                category="Industrial Asset",
                criticality="MEDIUM",
            )
            db.add(asset)
            db.flush()
            asset_map[code] = asset

    # 2. Rebuild WorkOrders for this plant
    existing_wos = {
        (wo.asset_id, wo.work_order_code): wo
        for wo in db.query(WorkOrder).filter(WorkOrder.plant_id == plant.id).all()
    }
    seen_wo_keys = set()

    for rwo in replay.work_orders:
        asset = asset_map[rwo.asset_code]
        key = (asset.id, rwo.work_order_code)
        seen_wo_keys.add(key)
        wo = existing_wos.get(key)
        if wo is None:
            wo = WorkOrder(
                plant_id=plant.id,
                asset_id=asset.id,
                work_order_code=rwo.work_order_code,
            )
            db.add(wo)
        wo.status = rwo.status
        wo.opened_at = rwo.opened_at
        wo.closed_at = rwo.closed_at
        wo.duration_seconds = rwo.duration_seconds
        wo.lifecycle_quality = rwo.lifecycle_quality
        wo.event_count = rwo.event_count
        wo.open_event_id = rwo.open_event_id
        wo.close_event_id = rwo.close_event_id
        wo.intervals_json = rwo.intervals
        wo.flags_json = rwo.flags
        db.flush()

    # Also ensure work orders whose only events were conflicted appear with CONFLICT status
    conflict_wo_groups: Dict[Tuple[str, str], List[EventVersion]] = defaultdict(list)
    for v in versions_rows:
        if v.source_event_id in replay.conflicted_event_ids:
            conflict_wo_groups[(v.asset_code, v.work_order_code)].append(v)

    for (asset_code, wo_code), cv_list in conflict_wo_groups.items():
        asset = asset_map[asset_code]
        key = (asset.id, wo_code)
        if key not in seen_wo_keys:
            seen_wo_keys.add(key)
            wo = existing_wos.get(key)
            if wo is None:
                wo = WorkOrder(
                    plant_id=plant.id,
                    asset_id=asset.id,
                    work_order_code=wo_code,
                )
                db.add(wo)
            wo.status = "CONFLICT"
            wo.opened_at = None
            wo.closed_at = None
            wo.duration_seconds = None
            wo.lifecycle_quality = "CONFLICT"
            wo.event_count = len(cv_list)
            wo.open_event_id = None
            wo.close_event_id = None
            wo.intervals_json = []
            wo.flags_json = ["id_conflict"]
            db.flush()
        else:
            wo = existing_wos[key]
            if "id_conflict" not in (wo.flags_json or []):
                wo.flags_json = list(wo.flags_json or []) + ["id_conflict"]
            wo.status = "CONFLICT"
            wo.lifecycle_quality = "CONFLICT"
            db.flush()

    # Remove stale auto-generated work orders that no longer have events
    for key, wo in existing_wos.items():
        if key not in seen_wo_keys:
            db.delete(wo)
    db.flush()

    wo_lookup = {
        (wo.asset_id, wo.work_order_code): wo
        for wo in db.query(WorkOrder).filter(WorkOrder.plant_id == plant.id).all()
    }

    # 3. Rebuild CanonicalEvents for this plant
    db.query(CanonicalEvent).filter(CanonicalEvent.plant_id == plant.id).delete(synchronize_session=False)
    db.flush()

    # Only one canonical row per (plant_id, source_event_id); for conflicted event_ids pick first version as representative quarantined row
    inserted_canonical_ids = set()
    for outcome in replay.canonical_outcomes:
        ev = outcome.event
        if ev.source_event_id in inserted_canonical_ids:
            continue
        inserted_canonical_ids.add(ev.source_event_id)
        asset = asset_map[ev.asset_code]
        wo = wo_lookup[(asset.id, ev.work_order_code)]
        ce = CanonicalEvent(
            plant_id=plant.id,
            source_event_id=ev.source_event_id,
            asset_id=asset.id,
            work_order_id=wo.id,
            event_type=ev.event_type,
            occurred_at=ev.occurred_at,
            received_at=ev.received_at,
            arrival_delay_seconds=outcome.arrival_delay_seconds,
            is_delayed=outcome.is_delayed,
            is_out_of_order=outcome.is_out_of_order,
            payload_hash=ev.payload_hash,
            processing_status=outcome.processing_status,
            lifecycle_flag=outcome.lifecycle_flag,
            first_raw_event_id=uuid.UUID(ev.first_raw_event_id) if ev.first_raw_event_id else None,
        )
        db.add(ce)
    db.flush()

    # 4. Sync automatic DataQualityIssues (preserve user review notes/status on existing issues)
    existing_issues = {
        (dq.issue_type, dq.source_event_id or "", str(dq.raw_event_id or "")): dq
        for dq in db.query(DataQualityIssue).filter(DataQualityIssue.plant_id == plant.id).all()
    }

    desired_issues: List[Tuple[str, str, Optional[str], Optional[str], Optional[str], str, str]] = []
    # (issue_type, source_event_id, raw_event_id, asset_code, work_order_code, severity, description)

    for issue in replay.issues:
        sev = "CRITICAL" if issue.reason == "id_conflict" else "WARNING"
        desired_issues.append((
            issue.reason,
            issue.event_id,
            None,
            issue.asset_code,
            issue.work_order_code,
            sev,
            issue.details,
        ))

    for outcome in replay.canonical_outcomes:
        if outcome.is_delayed and outcome.processing_status != "CONFLICT_QUARANTINED":
            ev = outcome.event
            desired_issues.append((
                "delayed_arrival",
                ev.source_event_id,
                ev.first_raw_event_id,
                ev.asset_code,
                ev.work_order_code,
                "INFO",
                f"Event '{ev.source_event_id}' arrived {outcome.arrival_delay_seconds}s after occurrence (threshold {delay_threshold_seconds}s).",
            ))
        if outcome.is_out_of_order and outcome.processing_status != "CONFLICT_QUARANTINED":
            ev = outcome.event
            desired_issues.append((
                "out_of_order",
                ev.source_event_id,
                ev.first_raw_event_id,
                ev.asset_code,
                ev.work_order_code,
                "WARNING",
                f"Event '{ev.source_event_id}' occurred at {ev.occurred_at.isoformat()} but arrived after later events.",
            ))

    for issue_type, src_id, raw_id, asset_code, wo_code, sev, desc in desired_issues:
        key_with_raw = (issue_type, src_id or "", str(raw_id or ""))
        key_no_raw = (issue_type, src_id or "", "")
        if key_with_raw not in existing_issues and key_no_raw not in existing_issues:
            dq = DataQualityIssue(
                plant_id=plant.id,
                raw_event_id=uuid.UUID(raw_id) if raw_id else None,
                source_event_id=src_id,
                asset_code=asset_code,
                work_order_code=wo_code,
                issue_type=issue_type,
                severity=sev,
                description=desc,
                review_status="OPEN",
            )
            db.add(dq)
            existing_issues[key_with_raw] = dq

    # 5. Generate rule-based operational Alerts (avoid duplicating active alerts of same type + entity)
    existing_alerts = {
        (a.alert_type, a.related_entity_id or ""): a
        for a in db.query(Alert).filter(Alert.plant_id == plant.id).all()
    }

    def ensure_alert(alert_type: str, entity_type: str, entity_id: str, severity: str, title: str, message: str):
        key = (alert_type, entity_id)
        if key not in existing_alerts:
            al = Alert(
                plant_id=plant.id,
                related_entity_type=entity_type,
                related_entity_id=entity_id,
                alert_type=alert_type,
                severity=severity,
                title=title,
                message=message,
            )
            db.add(al)
            existing_alerts[key] = al

    for issue in replay.issues:
        if issue.reason == "id_conflict":
            ensure_alert(
                "CONFLICTING_EVENT_ID",
                "event",
                issue.event_id,
                "CRITICAL",
                f"Conflicting event identifier {issue.event_id}",
                f"{plant.name} detected conflicting payloads for event {issue.event_id} ({issue.asset_code}/{issue.work_order_code}). Quarantined for review.",
            )
        elif issue.reason == "not_open":
            ensure_alert(
                "UNMATCHED_CLOSE",
                "work_order",
                f"{issue.asset_code}:{issue.work_order_code}:{issue.event_id}",
                "WARNING",
                f"Unmatched CLOSE event {issue.event_id}",
                f"{plant.name} received CLOSE event {issue.event_id} for {issue.asset_code} ({issue.work_order_code}) with no active OPEN state.",
            )
        elif issue.reason == "already_open":
            ensure_alert(
                "REPEATED_OPEN",
                "work_order",
                f"{issue.asset_code}:{issue.work_order_code}:{issue.event_id}",
                "WARNING",
                f"Repeated OPEN event {issue.event_id}",
                f"{plant.name} received duplicate OPEN event {issue.event_id} while {issue.asset_code} ({issue.work_order_code}) was already open.",
            )

    for outcome in replay.canonical_outcomes:
        if outcome.is_delayed and outcome.processing_status != "CONFLICT_QUARANTINED":
            ev = outcome.event
            ensure_alert(
                "DELAYED_EVENT_ARRIVAL",
                "event",
                ev.source_event_id,
                "INFO",
                f"Delayed event arrival ({ev.source_event_id})",
                f"Event {ev.source_event_id} on {ev.asset_code} arrived {outcome.arrival_delay_seconds}s after occurrence (threshold {delay_threshold_seconds}s).",
            )
        if outcome.is_out_of_order and outcome.processing_status != "CONFLICT_QUARANTINED":
            ev = outcome.event
            ensure_alert(
                "OUT_OF_ORDER_EVENT",
                "event",
                ev.source_event_id,
                "WARNING",
                f"Out-of-order event ({ev.source_event_id})",
                f"Event {ev.source_event_id} occurred at {ev.occurred_at.isoformat()} and was received out of chronological sequence.",
            )

    # Check long-running open work orders
    now = datetime.now(timezone.utc)
    for wo in wo_lookup.values():
        if wo.status == "OPEN" and wo.opened_at:
            open_hours = (now - wo.opened_at).total_seconds() / 3600.0
            if open_hours >= long_running_hours:
                ensure_alert(
                    "LONG_RUNNING_WORK_ORDER",
                    "work_order",
                    wo.work_order_code,
                    "WARNING",
                    f"Long-running open work order {wo.work_order_code}",
                    f"Work order {wo.work_order_code} in {plant.name} has remained OPEN for {int(open_hours)}h (threshold {long_running_hours}h).",
                )

    db.flush()


def ingest_rows_for_plant(
    db: Session,
    plant: Plant,
    filename: str,
    file_format: str,
    raw_rows: List[dict],
    user: Optional[User],
    column_mapping: Optional[Dict[str, str]] = None,
    strict_atomic: bool = True,
    max_rows: int = 1000,
) -> Tuple[ImportBatch, List[Dict]]:
    """
    Executes plant-scoped ingestion in a single database transaction.
    - When strict_atomic=True, any validation failure raises ValueError and rolls back.
    - Uses ON CONFLICT (plant_id, source_event_id, payload_hash) DO NOTHING for
      concurrency-safe exact deduplication while preserving differing versions.
    - Acquires pg_advisory_xact_lock on plant_id before rebuilding plant state.
    """
    ws_settings = get_workspace_settings(db)
    delay_threshold = ws_settings.event_delay_threshold_seconds
    long_running_hours = ws_settings.long_running_wo_hours

    parsed_rows: List[ParsedRowResult] = validate_and_normalize_rows(
        plant_id_str=str(plant.id),
        rows=raw_rows,
        column_mapping=column_mapping,
        expected_plant_code=plant.plant_code,
        max_rows=max_rows,
    )

    invalid_rows = [r for r in parsed_rows if r.validation_status == "INVALID"]
    if strict_atomic and invalid_rows:
        err_list = [
            {
                "row_number": r.row_number,
                "event_id": r.source_event_id,
                "errors": r.validation_errors,
            }
            for r in invalid_rows
        ]
        raise ValidationAbortError(
            message=f"Import rejected: {len(invalid_rows)} invalid row(s) found",
            errors=err_list,
        )

    # Acquire plant-scoped transaction advisory lock to serialize concurrent imports for the same plant
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:pid))"), {"pid": str(plant.id)})

    batch = ImportBatch(
        plant_id=plant.id,
        filename=filename,
        file_format=file_format,
        uploaded_by=user.id if user else None,
        total_records=len(parsed_rows),
        status="processing",
    )
    db.add(batch)
    db.flush()

    valid_count = 0
    accepted_count = 0
    duplicate_count = 0
    conflict_count = 0
    rejected_count = 0
    delayed_count = 0
    out_of_order_count = 0
    error_summary = []

    # Track max occurred_at previously known in plant for out-of-order flag on raw_events
    prev_max_occ_row = (
        db.query(EventVersion.occurred_at)
        .filter(EventVersion.plant_id == plant.id)
        .order_by(EventVersion.occurred_at.desc())
        .first()
    )
    max_occ_seen = prev_max_occ_row[0] if prev_max_occ_row else None

    # Preload existing event_id -> set of payload_hashes in this plant
    existing_hashes_by_eid: Dict[str, set] = defaultdict(set)
    for eid, phash in (
        db.query(EventVersion.source_event_id, EventVersion.payload_hash)
        .filter(EventVersion.plant_id == plant.id)
        .all()
    ):
        existing_hashes_by_eid[eid].add(phash)

    for row in parsed_rows:
        if row.validation_status == "INVALID":
            rejected_count += 1
            is_neg_delay = row.arrival_delay_seconds is not None and row.arrival_delay_seconds < 0
            raw_ev = RawEvent(
                import_batch_id=batch.id,
                plant_id=plant.id,
                row_number=row.row_number,
                source_event_id=row.source_event_id,
                asset_code=row.asset_code,
                work_order_code=row.work_order_code,
                event_type=row.event_type,
                occurred_at=row.occurred_at,
                received_at=row.received_at,
                payload_hash=None,
                raw_payload=row.raw_payload,
                validation_status="INVALID",
                validation_errors=row.validation_errors,
                processing_status="REJECTED",
                arrival_delay_seconds=row.arrival_delay_seconds,
                is_delayed=False,
                is_out_of_order=False,
            )
            db.add(raw_ev)
            db.flush()

            issue_type = "negative_arrival_delay" if is_neg_delay else "validation_error"
            dq = DataQualityIssue(
                plant_id=plant.id,
                raw_event_id=raw_ev.id,
                source_event_id=row.source_event_id,
                asset_code=row.asset_code,
                work_order_code=row.work_order_code,
                issue_type=issue_type,
                severity="CRITICAL" if is_neg_delay else "WARNING",
                description="; ".join(row.validation_errors),
                review_status="OPEN",
            )
            db.add(dq)
            error_summary.append({
                "row_number": row.row_number,
                "event_id": row.source_event_id,
                "errors": row.validation_errors,
            })
            continue

        valid_count += 1
        delay_sec = row.arrival_delay_seconds or 0
        is_delayed = delay_sec > delay_threshold
        is_ooo = max_occ_seen is not None and row.occurred_at < max_occ_seen
        if max_occ_seen is None or row.occurred_at > max_occ_seen:
            max_occ_seen = row.occurred_at

        if is_delayed:
            delayed_count += 1
        if is_ooo:
            out_of_order_count += 1

        raw_ev = RawEvent(
            import_batch_id=batch.id,
            plant_id=plant.id,
            row_number=row.row_number,
            source_event_id=row.source_event_id,
            asset_code=row.asset_code,
            work_order_code=row.work_order_code,
            event_type=row.event_type,
            occurred_at=row.occurred_at,
            received_at=row.received_at,
            payload_hash=row.payload_hash,
            raw_payload=row.raw_payload,
            validation_status="VALID",
            validation_errors=[],
            processing_status="PENDING",
            arrival_delay_seconds=delay_sec,
            is_delayed=is_delayed,
            is_out_of_order=is_ooo,
        )
        db.add(raw_ev)
        db.flush()

        # Atomic deduplication via PostgreSQL ON CONFLICT DO NOTHING
        stmt = (
            pg_insert(EventVersion)
            .values(
                plant_id=plant.id,
                source_event_id=row.source_event_id,
                payload_hash=row.payload_hash,
                asset_code=row.asset_code,
                work_order_code=row.work_order_code,
                event_type=row.event_type,
                occurred_at=row.occurred_at,
                received_at=row.received_at,
                first_raw_event_id=raw_ev.id,
            )
            .on_conflict_do_nothing(
                index_elements=["plant_id", "source_event_id", "payload_hash"]
            )
            .returning(EventVersion.id)
        )
        inserted_id = db.execute(stmt).scalar_one_or_none()

        if inserted_id is None:
            # Exact duplicate (same plant_id + source_event_id + payload_hash)
            duplicate_count += 1
            raw_ev.processing_status = "EXACT_DUPLICATE"
            dq_dup = DataQualityIssue(
                plant_id=plant.id,
                raw_event_id=raw_ev.id,
                source_event_id=row.source_event_id,
                asset_code=row.asset_code,
                work_order_code=row.work_order_code,
                issue_type="exact_duplicate",
                severity="INFO",
                description=f"Exact duplicate of event '{row.source_event_id}' skipped from canonical aggregation.",
                review_status="OPEN",
            )
            db.add(dq_dup)
        else:
            existing_hashes_by_eid[row.source_event_id].add(row.payload_hash)
            if len(existing_hashes_by_eid[row.source_event_id]) > 1:
                conflict_count += 1
                raw_ev.processing_status = "CONFLICT"
            else:
                accepted_count += 1
                raw_ev.processing_status = "ACCEPTED"

    batch.valid_records = valid_count
    batch.accepted_records = accepted_count
    batch.duplicate_records = duplicate_count
    batch.conflict_records = conflict_count
    batch.rejected_records = rejected_count
    batch.delayed_records = delayed_count
    batch.out_of_order_records = out_of_order_count
    batch.status = "completed"
    batch.error_summary_json = error_summary
    db.flush()

    rebuild_plant_state(
        db=db,
        plant=plant,
        delay_threshold_seconds=delay_threshold,
        long_running_hours=long_running_hours,
    )

    return batch, error_summary


class ValidationAbortError(Exception):
    def __init__(self, message: str, errors: List[Dict]):
        super().__init__(message)
        self.message = message
        self.errors = errors
