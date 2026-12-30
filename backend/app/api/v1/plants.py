from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    get_effective_plant_role,
    record_audit_log,
    require_global_role,
    resolve_authorized_plant,
)
from app.core.database import get_db
from app.models.entities import (
    Alert,
    Asset,
    CanonicalEvent,
    DataQualityIssue,
    Plant,
    RawEvent,
    User,
    WorkOrder,
)
from app.schemas.common import PlantCreate, PlantUpdate

router = APIRouter(tags=["Plants"])


def _build_plant_metrics(db: Session, plant: Plant, caller_role: str) -> dict:
    asset_count = db.query(func.count(Asset.id)).filter(Asset.plant_id == plant.id).scalar() or 0
    active_wo = (
        db.query(func.count(WorkOrder.id))
        .filter(WorkOrder.plant_id == plant.id, WorkOrder.status == "OPEN")
        .scalar()
        or 0
    )
    completed_wo = (
        db.query(func.count(WorkOrder.id))
        .filter(WorkOrder.plant_id == plant.id, WorkOrder.status == "CLOSED")
        .scalar()
        or 0
    )
    total_wo = db.query(func.count(WorkOrder.id)).filter(WorkOrder.plant_id == plant.id).scalar() or 0
    total_events = (
        db.query(func.count(CanonicalEvent.id))
        .filter(
            CanonicalEvent.plant_id == plant.id,
            CanonicalEvent.processing_status != "CONFLICT_QUARANTINED",
        )
        .scalar()
        or 0
    )
    latest_event_ts = (
        db.query(func.max(CanonicalEvent.occurred_at))
        .filter(CanonicalEvent.plant_id == plant.id)
        .scalar()
    )
    total_raw = db.query(func.count(RawEvent.id)).filter(RawEvent.plant_id == plant.id).scalar() or 0
    clean_raw = (
        db.query(func.count(RawEvent.id))
        .filter(
            RawEvent.plant_id == plant.id,
            RawEvent.validation_status == "VALID",
            RawEvent.processing_status == "ACCEPTED",
        )
        .scalar()
        or 0
    )
    quality_score = round((clean_raw / total_raw) * 100.0, 1) if total_raw > 0 else 100.0
    open_issues = (
        db.query(func.count(DataQualityIssue.id))
        .filter(DataQualityIssue.plant_id == plant.id, DataQualityIssue.review_status == "OPEN")
        .scalar()
        or 0
    )
    active_alerts = (
        db.query(func.count(Alert.id))
        .filter(Alert.plant_id == plant.id, Alert.acknowledged_at.is_(None))
        .scalar()
        or 0
    )

    return {
        "id": str(plant.id),
        "plant_code": plant.plant_code,
        "name": plant.name,
        "description": plant.description,
        "timezone": plant.timezone,
        "location": plant.location,
        "caller_role": caller_role,
        "asset_count": asset_count,
        "active_work_orders": active_wo,
        "completed_work_orders": completed_wo,
        "total_work_orders": total_wo,
        "total_events": total_events,
        "total_raw_records": total_raw,
        "latest_event_at": latest_event_ts.isoformat() if latest_event_ts else None,
        "data_quality_score": quality_score,
        "open_quality_issues": open_issues,
        "active_alerts": active_alerts,
        "created_at": plant.created_at.isoformat(),
        "updated_at": plant.updated_at.isoformat(),
    }


@router.get("/plants")
@router.get("/sites")
def list_plants(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant_ids = get_accessible_plant_ids(db, current_user)
    q = db.query(Plant)
    if plant_ids is not None:
        if not plant_ids:
            return {"items": [], "total": 0}
        q = q.filter(Plant.id.in_(plant_ids))
    plants = q.order_by(Plant.name.asc()).all()
    items = [
        _build_plant_metrics(db, p, get_effective_plant_role(db, current_user, p.id) or "viewer")
        for p in plants
    ]
    return {"items": items, "total": len(items)}


@router.post("/plants", status_code=status.HTTP_201_CREATED)
def create_plant(
    payload: PlantCreate,
    current_user: User = Depends(require_global_role("admin")),
    db: Session = Depends(get_db),
):
    code = payload.plant_code.strip().upper()
    if db.query(Plant).filter(Plant.plant_code == code).first():
        raise HTTPException(status_code=409, detail=f"Plant code '{code}' already exists")
    plant = Plant(
        plant_code=code,
        name=payload.name.strip(),
        description=payload.description,
        timezone=payload.timezone,
        location=payload.location,
    )
    db.add(plant)
    db.flush()
    record_audit_log(db, current_user, "CREATE_PLANT", "plant", str(plant.id), {"plant_code": code})
    db.commit()
    db.refresh(plant)
    return _build_plant_metrics(db, plant, "admin")


@router.get("/plants/{plant_id}")
@router.get("/sites/{plant_id}")
def get_plant_detail(
    plant_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
    role = get_effective_plant_role(db, current_user, plant.id) or "viewer"
    summary = _build_plant_metrics(db, plant, role)

    assets = (
        db.query(Asset)
        .filter(Asset.plant_id == plant.id)
        .order_by(Asset.asset_code.asc())
        .all()
    )
    active_wos = (
        db.query(WorkOrder, Asset.asset_code)
        .join(Asset, Asset.id == WorkOrder.asset_id)
        .filter(WorkOrder.plant_id == plant.id, WorkOrder.status == "OPEN")
        .order_by(WorkOrder.opened_at.desc())
        .all()
    )
    recent_alerts = (
        db.query(Alert)
        .filter(Alert.plant_id == plant.id)
        .order_by(Alert.created_at.desc())
        .limit(10)
        .all()
    )
    recent_issues = (
        db.query(DataQualityIssue)
        .filter(DataQualityIssue.plant_id == plant.id)
        .order_by(DataQualityIssue.created_at.desc())
        .limit(10)
        .all()
    )

    return {
        **summary,
        "assets": [
            {
                "id": str(a.id),
                "asset_code": a.asset_code,
                "name": a.name,
                "category": a.category,
                "criticality": a.criticality,
                "location_detail": a.location_detail,
            }
            for a in assets
        ],
        "active_work_orders_list": [
            {
                "id": str(wo.id),
                "work_order_code": wo.work_order_code,
                "asset_code": acode,
                "status": wo.status,
                "opened_at": wo.opened_at.isoformat() if wo.opened_at else None,
                "lifecycle_quality": wo.lifecycle_quality,
            }
            for wo, acode in active_wos
        ],
        "recent_alerts": [
            {
                "id": str(al.id),
                "alert_type": al.alert_type,
                "severity": al.severity,
                "title": al.title,
                "message": al.message,
                "acknowledged_at": al.acknowledged_at.isoformat() if al.acknowledged_at else None,
                "created_at": al.created_at.isoformat(),
            }
            for al in recent_alerts
        ],
        "recent_issues": [
            {
                "id": str(dq.id),
                "issue_type": dq.issue_type,
                "severity": dq.severity,
                "source_event_id": dq.source_event_id,
                "asset_code": dq.asset_code,
                "description": dq.description,
                "review_status": dq.review_status,
                "created_at": dq.created_at.isoformat(),
            }
            for dq in recent_issues
        ],
    }


@router.patch("/plants/{plant_id}")
def update_plant(
    plant_id: str,
    payload: PlantUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant = resolve_authorized_plant(db, current_user, plant_id, min_role="manager")
    if payload.name is not None:
        plant.name = payload.name.strip()
    if payload.description is not None:
        plant.description = payload.description
    if payload.timezone is not None:
        plant.timezone = payload.timezone
    if payload.location is not None:
        plant.location = payload.location
    record_audit_log(db, current_user, "UPDATE_PLANT", "plant", str(plant.id))
    db.commit()
    db.refresh(plant)
    role = get_effective_plant_role(db, current_user, plant.id) or "manager"
    return _build_plant_metrics(db, plant, role)
