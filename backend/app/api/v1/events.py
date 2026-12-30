from datetime import datetime
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import asc, desc, or_
from sqlalchemy.orm import Session

from app.api.deps import get_accessible_plant_ids, get_current_user, resolve_authorized_plant
from app.core.database import get_db
from app.models.entities import (
    CanonicalEvent,
    EventVersion,
    ImportBatch,
    Plant,
    RawEvent,
    User,
)

router = APIRouter(prefix="/events", tags=["Events"])


@router.get("")
def list_events(
    plant_id: Optional[str] = Query(default=None),
    asset_code: Optional[str] = Query(default=None),
    work_order_code: Optional[str] = Query(default=None),
    event_type: Optional[str] = Query(default=None),
    validation_status: Optional[str] = Query(default=None),
    processing_status: Optional[str] = Query(default=None),
    duplicates_only: Optional[bool] = Query(default=None),
    delayed_only: Optional[bool] = Query(default=None),
    out_of_order_only: Optional[bool] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    search: Optional[str] = Query(default=None),
    sort_by: str = Query(default="occurred_at"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Lists raw ingestion event records alongside their validation & processing outcome
    so duplicates, conflicts, delayed, out-of-order, and invalid records are all inspectable.
    """
    accessible_ids = get_accessible_plant_ids(db, current_user)
    q = (
        db.query(RawEvent, Plant, ImportBatch)
        .join(Plant, Plant.id == RawEvent.plant_id)
        .join(ImportBatch, ImportBatch.id == RawEvent.import_batch_id)
    )

    if accessible_ids is not None:
        if not accessible_ids:
            return {"items": [], "total": 0, "page": page, "page_size": page_size}
        q = q.filter(RawEvent.plant_id.in_(accessible_ids))

    if plant_id:
        plant = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(RawEvent.plant_id == plant.id)

    if asset_code:
        q = q.filter(RawEvent.asset_code == asset_code.strip())
    if work_order_code:
        q = q.filter(RawEvent.work_order_code == work_order_code.strip())
    if event_type:
        q = q.filter(RawEvent.event_type == event_type.strip().upper())
    if validation_status:
        q = q.filter(RawEvent.validation_status == validation_status.strip().upper())
    if processing_status:
        q = q.filter(RawEvent.processing_status == processing_status.strip().upper())
    if duplicates_only is True:
        q = q.filter(RawEvent.processing_status == "EXACT_DUPLICATE")
    if delayed_only is True:
        q = q.filter(RawEvent.is_delayed.is_(True))
    if out_of_order_only is True:
        q = q.filter(RawEvent.is_out_of_order.is_(True))
    if date_from:
        q = q.filter(RawEvent.occurred_at >= date_from)
    if date_to:
        q = q.filter(RawEvent.occurred_at <= date_to)

    if search:
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                RawEvent.source_event_id.ilike(term),
                RawEvent.asset_code.ilike(term),
                RawEvent.work_order_code.ilike(term),
                Plant.name.ilike(term),
            )
        )

    sort_col = {
        "occurred_at": RawEvent.occurred_at,
        "received_at": RawEvent.received_at,
        "ingested_at": RawEvent.ingested_at,
        "source_event_id": RawEvent.source_event_id,
        "arrival_delay_seconds": RawEvent.arrival_delay_seconds,
    }.get(sort_by, RawEvent.occurred_at)
    q = q.order_by(
        asc(sort_col).nullslast() if sort_dir.lower() == "asc" else desc(sort_col).nullslast(),
        RawEvent.row_number.asc(),
    )

    total = q.count()
    rows = q.offset((page - 1) * page_size).limit(page_size).all()

    items = []
    for rv, pl, batch in rows:
        items.append({
            "id": str(rv.id),
            "plant_id": str(pl.id),
            "plant_code": pl.plant_code,
            "plant_name": pl.name,
            "source_event_id": rv.source_event_id,
            "asset_code": rv.asset_code,
            "work_order_code": rv.work_order_code,
            "event_type": rv.event_type,
            "occurred_at": rv.occurred_at.isoformat() if rv.occurred_at else None,
            "received_at": rv.received_at.isoformat() if rv.received_at else None,
            "arrival_delay_seconds": rv.arrival_delay_seconds,
            "is_delayed": rv.is_delayed,
            "is_out_of_order": rv.is_out_of_order,
            "validation_status": rv.validation_status,
            "processing_status": rv.processing_status,
            "source_filename": batch.filename,
            "ingested_at": rv.ingested_at.isoformat(),
            "row_number": rv.row_number,
        })

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
    }


def _resolve_raw_event(db: Session, user: User, event_id: str):
    try:
        uid = uuid.UUID(event_id)
        row = (
            db.query(RawEvent, Plant, ImportBatch)
            .join(Plant, Plant.id == RawEvent.plant_id)
            .join(ImportBatch, ImportBatch.id == RawEvent.import_batch_id)
            .filter(RawEvent.id == uid)
            .first()
        )
    except ValueError:
        accessible_ids = get_accessible_plant_ids(db, user)
        q = (
            db.query(RawEvent, Plant, ImportBatch)
            .join(Plant, Plant.id == RawEvent.plant_id)
            .join(ImportBatch, ImportBatch.id == RawEvent.import_batch_id)
            .filter(RawEvent.source_event_id == event_id)
        )
        if accessible_ids is not None:
            q = q.filter(RawEvent.plant_id.in_(accessible_ids))
        row = q.first()

    if not row:
        raise HTTPException(status_code=404, detail="Event not found")
    rv, plant, batch = row
    resolve_authorized_plant(db, user, str(plant.id), min_role="viewer")
    return rv, plant, batch


@router.get("/{event_id}")
def get_event_detail(
    event_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rv, plant, batch = _resolve_raw_event(db, current_user, event_id)

    versions = []
    if rv.source_event_id:
        versions = (
            db.query(EventVersion)
            .filter(
                EventVersion.plant_id == plant.id,
                EventVersion.source_event_id == rv.source_event_id,
            )
            .all()
        )

    canonical = None
    if rv.source_event_id:
        canonical = (
            db.query(CanonicalEvent)
            .filter(
                CanonicalEvent.plant_id == plant.id,
                CanonicalEvent.source_event_id == rv.source_event_id,
            )
            .first()
        )

    # Build visual processing pipeline stages
    pipeline = [
        {
            "stage": "Raw Event",
            "status": "COMPLETED",
            "detail": f"Ingested row #{rv.row_number} from {batch.filename}",
        },
        {
            "stage": "Validation",
            "status": "PASSED" if rv.validation_status == "VALID" else "FAILED",
            "detail": "Schema and UTC timestamp checks passed" if rv.validation_status == "VALID" else "; ".join(rv.validation_errors or []),
        },
        {
            "stage": "Deduplication",
            "status": (
                "SKIPPED" if rv.validation_status != "VALID"
                else "CONFLICT" if len(versions) > 1
                else "DUPLICATE" if rv.processing_status == "EXACT_DUPLICATE"
                else "UNIQUE"
            ),
            "detail": (
                f"{len(versions)} distinct payload versions detected for {plant.plant_code}/{rv.source_event_id}"
                if len(versions) > 1
                else "Exact duplicate payload skipped" if rv.processing_status == "EXACT_DUPLICATE"
                else "Unique canonical payload accepted"
            ),
        },
        {
            "stage": "Ordering",
            "status": "OUT_OF_ORDER" if rv.is_out_of_order else "IN_SEQUENCE" if rv.validation_status == "VALID" else "SKIPPED",
            "detail": (
                "Arrived out of chronological occurrence order; lifecycle replayed using occurred_at"
                if rv.is_out_of_order
                else "Chronologically aligned"
            ),
        },
        {
            "stage": "Lifecycle Processing",
            "status": canonical.processing_status if canonical else "EXCLUDED",
            "detail": (
                f"Flagged: {canonical.lifecycle_flag}" if canonical and canonical.lifecycle_flag
                else "Applied to work order lifecycle" if canonical and canonical.processing_status == "ACCEPTED"
                else "Excluded from canonical metrics"
            ),
        },
        {
            "stage": "Analytics",
            "status": "INCLUDED" if (canonical and canonical.processing_status != "CONFLICT_QUARANTINED" and rv.processing_status != "EXACT_DUPLICATE") else "EXCLUDED",
            "detail": "Contributes to plant operational metrics" if (canonical and canonical.processing_status != "CONFLICT_QUARANTINED" and rv.processing_status != "EXACT_DUPLICATE") else "Quarantined or deduplicated from metrics",
        },
    ]

    return {
        "id": str(rv.id),
        "plant_id": str(plant.id),
        "plant_code": plant.plant_code,
        "plant_name": plant.name,
        "import_batch_id": str(batch.id),
        "source_filename": batch.filename,
        "ingested_at": rv.ingested_at.isoformat(),
        "row_number": rv.row_number,
        "source_event_id": rv.source_event_id,
        "asset_code": rv.asset_code,
        "work_order_code": rv.work_order_code,
        "event_type": rv.event_type,
        "occurred_at": rv.occurred_at.isoformat() if rv.occurred_at else None,
        "received_at": rv.received_at.isoformat() if rv.received_at else None,
        "arrival_delay_seconds": rv.arrival_delay_seconds,
        "is_delayed": rv.is_delayed,
        "is_out_of_order": rv.is_out_of_order,
        "payload_hash": rv.payload_hash,
        "raw_payload": rv.raw_payload,
        "validation_status": rv.validation_status,
        "validation_errors": rv.validation_errors or [],
        "processing_status": rv.processing_status,
        "duplicate_count_versions": len(versions),
        "versions": [
            {
                "id": str(v.id),
                "asset_code": v.asset_code,
                "work_order_code": v.work_order_code,
                "event_type": v.event_type,
                "occurred_at": v.occurred_at.isoformat(),
                "received_at": v.received_at.isoformat(),
                "payload_hash": v.payload_hash,
            }
            for v in versions
        ],
        "pipeline": pipeline,
    }


@router.get("/{event_id}/related")
def get_related_events(
    event_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rv, plant, _ = _resolve_raw_event(db, current_user, event_id)
    q = db.query(RawEvent).filter(
        RawEvent.plant_id == plant.id,
        RawEvent.id != rv.id,
    )
    filters = []
    if rv.source_event_id:
        filters.append(RawEvent.source_event_id == rv.source_event_id)
    if rv.work_order_code:
        filters.append(RawEvent.work_order_code == rv.work_order_code)
    if not filters:
        return {"items": []}

    related = q.filter(or_(*filters)).order_by(RawEvent.occurred_at.asc().nullslast()).limit(50).all()
    return {
        "items": [
            {
                "id": str(item.id),
                "source_event_id": item.source_event_id,
                "asset_code": item.asset_code,
                "work_order_code": item.work_order_code,
                "event_type": item.event_type,
                "occurred_at": item.occurred_at.isoformat() if item.occurred_at else None,
                "received_at": item.received_at.isoformat() if item.received_at else None,
                "processing_status": item.processing_status,
                "validation_status": item.validation_status,
            }
            for item in related
        ]
    }
