from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import asc, desc, func, or_
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    record_audit_log,
    resolve_authorized_plant,
)
from app.core.database import get_db
from app.models.entities import (
    Asset,
    CanonicalEvent,
    DataQualityIssue,
    Plant,
    User,
    WorkOrder,
)
from app.schemas.common import AssetCreate, AssetUpdate

router = APIRouter(prefix="/assets", tags=["Assets"])


def _serialize_asset(db: Session, asset: Asset, plant: Plant) -> dict:
    active_wo_count = (
        db.query(func.count(WorkOrder.id))
        .filter(WorkOrder.asset_id == asset.id, WorkOrder.status == "OPEN")
        .scalar()
        or 0
    )
    total_wo_count = (
        db.query(func.count(WorkOrder.id))
        .filter(WorkOrder.asset_id == asset.id)
        .scalar()
        or 0
    )
    last_ev = (
        db.query(CanonicalEvent)
        .filter(
            CanonicalEvent.asset_id == asset.id,
            CanonicalEvent.processing_status != "CONFLICT_QUARANTINED",
        )
        .order_by(CanonicalEvent.occurred_at.desc(), CanonicalEvent.source_event_id.desc())
        .first()
    )
    event_count = (
        db.query(func.count(CanonicalEvent.id))
        .filter(
            CanonicalEvent.asset_id == asset.id,
            CanonicalEvent.processing_status != "CONFLICT_QUARANTINED",
        )
        .scalar()
        or 0
    )

    if active_wo_count > 0:
        maintenance_state = "ACTIVE_MAINTENANCE"
    elif total_wo_count > 0:
        maintenance_state = "NO_OPEN_WORK_ORDERS"
    else:
        maintenance_state = "UNMONITORED"

    return {
        "id": str(asset.id),
        "plant_id": str(plant.id),
        "plant_code": plant.plant_code,
        "plant_name": plant.name,
        "asset_code": asset.asset_code,
        "name": asset.name,
        "category": asset.category,
        "criticality": asset.criticality,
        "location_detail": asset.location_detail,
        "metadata_json": asset.metadata_json or {},
        "maintenance_state": maintenance_state,
        "active_work_orders": active_wo_count,
        "total_work_orders": total_wo_count,
        "event_count": event_count,
        "last_event_at": last_ev.occurred_at.isoformat() if last_ev else None,
        "last_event_type": last_ev.event_type if last_ev else None,
        "updated_at": asset.updated_at.isoformat(),
    }


@router.get("")
def list_assets(
    plant_id: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    maintenance_state: Optional[str] = Query(default=None),
    sort_by: str = Query(default="asset_code"),
    sort_dir: str = Query(default="asc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible_ids = get_accessible_plant_ids(db, current_user)
    q = db.query(Asset, Plant).join(Plant, Plant.id == Asset.plant_id)

    if accessible_ids is not None:
        if not accessible_ids:
            return {"items": [], "total": 0, "page": page, "page_size": page_size}
        q = q.filter(Asset.plant_id.in_(accessible_ids))

    if plant_id:
        plant = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(Asset.plant_id == plant.id)

    if search:
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Asset.asset_code.ilike(term),
                Asset.name.ilike(term),
                Asset.category.ilike(term),
                Plant.name.ilike(term),
            )
        )

    sort_col = {
        "asset_code": Asset.asset_code,
        "name": Asset.name,
        "category": Asset.category,
        "updated_at": Asset.updated_at,
        "plant_name": Plant.name,
    }.get(sort_by, Asset.asset_code)
    q = q.order_by(asc(sort_col) if sort_dir.lower() == "asc" else desc(sort_col))

    rows = q.all()
    serialized = [_serialize_asset(db, asset, plant) for asset, plant in rows]

    if maintenance_state:
        serialized = [s for s in serialized if s["maintenance_state"] == maintenance_state]

    total = len(serialized)
    start = (page - 1) * page_size
    end = start + page_size
    return {
        "items": serialized[start:end],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_asset(
    payload: AssetCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant = resolve_authorized_plant(db, current_user, payload.plant_id, min_role="manager")
    code = payload.asset_code.strip()
    if db.query(Asset).filter(Asset.plant_id == plant.id, Asset.asset_code == code).first():
        raise HTTPException(status_code=409, detail=f"Asset '{code}' already exists in {plant.name}")

    asset = Asset(
        plant_id=plant.id,
        asset_code=code,
        name=payload.name.strip(),
        category=payload.category.strip(),
        criticality=payload.criticality.strip().upper(),
        location_detail=payload.location_detail,
        metadata_json=payload.metadata_json,
    )
    db.add(asset)
    db.flush()
    record_audit_log(db, current_user, "CREATE_ASSET", "asset", str(asset.id), {"asset_code": code})
    db.commit()
    db.refresh(asset)
    return _serialize_asset(db, asset, plant)


def _resolve_authorized_asset(db: Session, user: User, asset_id: str):
    try:
        auid = uuid.UUID(asset_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Asset not found")
    row = db.query(Asset, Plant).join(Plant, Plant.id == Asset.plant_id).filter(Asset.id == auid).first()
    if not row:
        raise HTTPException(status_code=404, detail="Asset not found")
    asset, plant = row
    resolve_authorized_plant(db, user, str(plant.id), min_role="viewer")
    return asset, plant


@router.get("/{asset_id}")
def get_asset_detail(
    asset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset, plant = _resolve_authorized_asset(db, current_user, asset_id)
    base = _serialize_asset(db, asset, plant)

    work_orders = (
        db.query(WorkOrder)
        .filter(WorkOrder.asset_id == asset.id)
        .order_by(WorkOrder.opened_at.desc().nullslast())
        .all()
    )
    durations = [w.duration_seconds for w in work_orders if w.status == "CLOSED" and w.duration_seconds is not None]
    avg_duration = round(sum(durations) / len(durations), 1) if durations else None
    max_duration = max(durations) if durations else None
    min_duration = min(durations) if durations else None

    issues = (
        db.query(DataQualityIssue)
        .filter(DataQualityIssue.plant_id == plant.id, DataQualityIssue.asset_code == asset.asset_code)
        .order_by(DataQualityIssue.created_at.desc())
        .all()
    )

    return {
        **base,
        "duration_stats": {
            "completed_count": len(durations),
            "avg_seconds": avg_duration,
            "min_seconds": min_duration,
            "max_seconds": max_duration,
        },
        "work_orders": [
            {
                "id": str(w.id),
                "work_order_code": w.work_order_code,
                "status": w.status,
                "opened_at": w.opened_at.isoformat() if w.opened_at else None,
                "closed_at": w.closed_at.isoformat() if w.closed_at else None,
                "duration_seconds": w.duration_seconds,
                "lifecycle_quality": w.lifecycle_quality,
                "event_count": w.event_count,
                "flags": w.flags_json or [],
            }
            for w in work_orders
        ],
        "data_quality_issues": [
            {
                "id": str(dq.id),
                "issue_type": dq.issue_type,
                "severity": dq.severity,
                "source_event_id": dq.source_event_id,
                "work_order_code": dq.work_order_code,
                "description": dq.description,
                "review_status": dq.review_status,
                "created_at": dq.created_at.isoformat(),
            }
            for dq in issues
        ],
    }


@router.patch("/{asset_id}")
def update_asset(
    asset_id: str,
    payload: AssetUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset, plant = _resolve_authorized_asset(db, current_user, asset_id)
    resolve_authorized_plant(db, current_user, str(plant.id), min_role="manager")
    if payload.name is not None:
        asset.name = payload.name.strip()
    if payload.category is not None:
        asset.category = payload.category.strip()
    if payload.criticality is not None:
        asset.criticality = payload.criticality.strip().upper()
    if payload.location_detail is not None:
        asset.location_detail = payload.location_detail
    if payload.metadata_json is not None:
        asset.metadata_json = payload.metadata_json
    record_audit_log(db, current_user, "UPDATE_ASSET", "asset", str(asset.id))
    db.commit()
    db.refresh(asset)
    return _serialize_asset(db, asset, plant)


@router.get("/{asset_id}/timeline")
def get_asset_timeline(
    asset_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    asset, plant = _resolve_authorized_asset(db, current_user, asset_id)
    events = (
        db.query(CanonicalEvent, WorkOrder.work_order_code)
        .join(WorkOrder, WorkOrder.id == CanonicalEvent.work_order_id)
        .filter(CanonicalEvent.asset_id == asset.id)
        .order_by(CanonicalEvent.occurred_at.asc(), CanonicalEvent.source_event_id.asc())
        .all()
    )
    return {
        "asset_id": str(asset.id),
        "asset_code": asset.asset_code,
        "plant_name": plant.name,
        "items": [
            {
                "id": str(ev.id),
                "source_event_id": ev.source_event_id,
                "work_order_id": str(ev.work_order_id),
                "work_order_code": wo_code,
                "event_type": ev.event_type,
                "occurred_at": ev.occurred_at.isoformat(),
                "received_at": ev.received_at.isoformat(),
                "arrival_delay_seconds": ev.arrival_delay_seconds,
                "is_delayed": ev.is_delayed,
                "is_out_of_order": ev.is_out_of_order,
                "processing_status": ev.processing_status,
                "lifecycle_flag": ev.lifecycle_flag,
            }
            for ev, wo_code in events
        ],
    }
