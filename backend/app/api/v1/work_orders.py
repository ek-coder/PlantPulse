from datetime import datetime
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import asc, desc, or_
from sqlalchemy.orm import Session

from app.api.deps import get_accessible_plant_ids, get_current_user, resolve_authorized_plant
from app.core.database import get_db
from app.models.entities import (
    Asset,
    CanonicalEvent,
    EventVersion,
    Plant,
    RawEvent,
    User,
    WorkOrder,
)

router = APIRouter(prefix="/work-orders", tags=["Work Orders"])


def _serialize_work_order(wo: WorkOrder, plant: Plant, asset: Asset) -> dict:
    return {
        "id": str(wo.id),
        "plant_id": str(plant.id),
        "plant_code": plant.plant_code,
        "plant_name": plant.name,
        "asset_id": str(asset.id),
        "asset_code": asset.asset_code,
        "asset_name": asset.name,
        "work_order_code": wo.work_order_code,
        "status": wo.status,
        "opened_at": wo.opened_at.isoformat() if wo.opened_at else None,
        "closed_at": wo.closed_at.isoformat() if wo.closed_at else None,
        "duration_seconds": wo.duration_seconds,
        "lifecycle_quality": wo.lifecycle_quality,
        "event_count": wo.event_count,
        "open_event_id": wo.open_event_id,
        "close_event_id": wo.close_event_id,
        "intervals": wo.intervals_json or [],
        "flags": wo.flags_json or [],
        "updated_at": wo.updated_at.isoformat(),
    }


@router.get("")
def list_work_orders(
    plant_id: Optional[str] = Query(default=None),
    asset_id: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    incomplete_only: bool = Query(default=False),
    sort_by: str = Query(default="opened_at"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible_ids = get_accessible_plant_ids(db, current_user)
    q = (
        db.query(WorkOrder, Plant, Asset)
        .join(Plant, Plant.id == WorkOrder.plant_id)
        .join(Asset, Asset.id == WorkOrder.asset_id)
    )

    if accessible_ids is not None:
        if not accessible_ids:
            return {"items": [], "total": 0, "page": page, "page_size": page_size}
        q = q.filter(WorkOrder.plant_id.in_(accessible_ids))

    if plant_id:
        plant = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(WorkOrder.plant_id == plant.id)

    if asset_id:
        try:
            q = q.filter(WorkOrder.asset_id == uuid.UUID(asset_id))
        except ValueError:
            q = q.filter(Asset.asset_code == asset_id)

    if status_filter:
        q = q.filter(WorkOrder.status == status_filter.upper())

    if incomplete_only:
        q = q.filter(WorkOrder.status.in_(["OPEN", "INCOMPLETE", "CONFLICT"]))

    if search:
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                WorkOrder.work_order_code.ilike(term),
                Asset.asset_code.ilike(term),
                Plant.name.ilike(term),
            )
        )

    if date_from:
        q = q.filter(or_(WorkOrder.opened_at >= date_from, WorkOrder.closed_at >= date_from))
    if date_to:
        q = q.filter(or_(WorkOrder.opened_at <= date_to, WorkOrder.closed_at <= date_to))

    sort_col = {
        "work_order_code": WorkOrder.work_order_code,
        "duration_seconds": WorkOrder.duration_seconds,
        "opened_at": WorkOrder.opened_at,
        "closed_at": WorkOrder.closed_at,
        "status": WorkOrder.status,
    }.get(sort_by, WorkOrder.opened_at)

    order_expr = asc(sort_col).nullslast() if sort_dir.lower() == "asc" else desc(sort_col).nullslast()
    q = q.order_by(order_expr, WorkOrder.work_order_code.asc())

    total = q.count()
    rows = q.offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [_serialize_work_order(wo, pl, asset) for wo, pl, asset in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


def _resolve_wo(db: Session, user: User, wo_id: str):
    try:
        uid = uuid.UUID(wo_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Work order not found")
    row = (
        db.query(WorkOrder, Plant, Asset)
        .join(Plant, Plant.id == WorkOrder.plant_id)
        .join(Asset, Asset.id == WorkOrder.asset_id)
        .filter(WorkOrder.id == uid)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Work order not found")
    wo, plant, asset = row
    resolve_authorized_plant(db, user, str(plant.id), min_role="viewer")
    return wo, plant, asset


@router.get("/{wo_id}")
def get_work_order_detail(
    wo_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    wo, plant, asset = _resolve_wo(db, current_user, wo_id)
    data = _serialize_work_order(wo, plant, asset)

    events = (
        db.query(CanonicalEvent)
        .filter(CanonicalEvent.work_order_id == wo.id)
        .order_by(CanonicalEvent.occurred_at.asc(), CanonicalEvent.source_event_id.asc())
        .all()
    )
    raw_history = (
        db.query(RawEvent)
        .filter(
            RawEvent.plant_id == plant.id,
            RawEvent.asset_code == asset.asset_code,
            RawEvent.work_order_code == wo.work_order_code,
        )
        .order_by(RawEvent.ingested_at.asc(), RawEvent.row_number.asc())
        .all()
    )

    return {
        **data,
        "events": [
            {
                "id": str(ev.id),
                "source_event_id": ev.source_event_id,
                "event_type": ev.event_type,
                "occurred_at": ev.occurred_at.isoformat(),
                "received_at": ev.received_at.isoformat(),
                "arrival_delay_seconds": ev.arrival_delay_seconds,
                "is_delayed": ev.is_delayed,
                "is_out_of_order": ev.is_out_of_order,
                "processing_status": ev.processing_status,
                "lifecycle_flag": ev.lifecycle_flag,
            }
            for ev in events
        ],
        "processing_history": [
            {
                "raw_event_id": str(rv.id),
                "source_event_id": rv.source_event_id,
                "event_type": rv.event_type,
                "validation_status": rv.validation_status,
                "processing_status": rv.processing_status,
                "ingested_at": rv.ingested_at.isoformat(),
                "row_number": rv.row_number,
            }
            for rv in raw_history
        ],
    }


@router.get("/{wo_id}/events")
def get_work_order_events(
    wo_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    wo, plant, asset = _resolve_wo(db, current_user, wo_id)
    versions = (
        db.query(EventVersion)
        .filter(
            EventVersion.plant_id == plant.id,
            EventVersion.asset_code == asset.asset_code,
            EventVersion.work_order_code == wo.work_order_code,
        )
        .order_by(EventVersion.occurred_at.asc(), EventVersion.source_event_id.asc())
        .all()
    )
    return {
        "work_order_id": str(wo.id),
        "work_order_code": wo.work_order_code,
        "items": [
            {
                "id": str(v.id),
                "source_event_id": v.source_event_id,
                "event_type": v.event_type,
                "occurred_at": v.occurred_at.isoformat(),
                "received_at": v.received_at.isoformat(),
                "payload_hash": v.payload_hash,
            }
            for v in versions
        ],
    }
