from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    record_audit_log,
    require_global_role,
)
from app.api.v1.auth import serialize_user
from app.core.database import check_db_health, get_db
from app.core.security import hash_password
from app.models.entities import (
    Alert,
    Asset,
    AuditLog,
    Plant,
    RawEvent,
    User,
    UserPlantAccess,
    WorkOrder,
)
from app.processing.ingestion import get_workspace_settings, rebuild_plant_state
from app.schemas.common import UserCreate, UserUpdate, WorkspaceSettingsUpdate

router = APIRouter(tags=["System & Settings"])


@router.get("/healthz")
def healthz():
    db_ok = check_db_health()
    if not db_ok:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"status": "degraded", "database": "unreachable"},
        )
    return {"status": "ok", "database": "reachable"}


@router.get("/search")
def global_search(
    q: str = Query(min_length=1, max_length=120),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    term = f"%{q.strip()}%"
    accessible = get_accessible_plant_ids(db, current_user)
    if accessible is not None and len(accessible) == 0:
        return {"plants": [], "assets": [], "work_orders": [], "events": [], "alerts": []}

    pq = db.query(Plant).filter(or_(Plant.name.ilike(term), Plant.plant_code.ilike(term)))
    if accessible is not None:
        pq = pq.filter(Plant.id.in_(accessible))
    plants = pq.limit(5).all()

    aq = db.query(Asset, Plant).join(Plant, Plant.id == Asset.plant_id).filter(
        or_(Asset.asset_code.ilike(term), Asset.name.ilike(term), Asset.category.ilike(term))
    )
    if accessible is not None:
        aq = aq.filter(Asset.plant_id.in_(accessible))
    assets = aq.limit(8).all()

    wq = (
        db.query(WorkOrder, Plant, Asset)
        .join(Plant, Plant.id == WorkOrder.plant_id)
        .join(Asset, Asset.id == WorkOrder.asset_id)
        .filter(or_(WorkOrder.work_order_code.ilike(term), Asset.asset_code.ilike(term)))
    )
    if accessible is not None:
        wq = wq.filter(WorkOrder.plant_id.in_(accessible))
    wos = wq.limit(8).all()

    eq = db.query(RawEvent, Plant).join(Plant, Plant.id == RawEvent.plant_id).filter(
        or_(
            RawEvent.source_event_id.ilike(term),
            RawEvent.asset_code.ilike(term),
            RawEvent.work_order_code.ilike(term),
        )
    )
    if accessible is not None:
        eq = eq.filter(RawEvent.plant_id.in_(accessible))
    events = eq.order_by(RawEvent.occurred_at.desc().nullslast()).limit(8).all()

    alq = db.query(Alert, Plant).join(Plant, Plant.id == Alert.plant_id).filter(
        or_(Alert.title.ilike(term), Alert.message.ilike(term), Alert.alert_type.ilike(term))
    )
    if accessible is not None:
        alq = alq.filter(Alert.plant_id.in_(accessible))
    alerts = alq.order_by(Alert.created_at.desc()).limit(6).all()

    return {
        "plants": [
            {"id": str(p.id), "plant_code": p.plant_code, "name": p.name}
            for p in plants
        ],
        "assets": [
            {
                "id": str(a.id),
                "asset_code": a.asset_code,
                "name": a.name,
                "plant_name": pl.name,
                "plant_code": pl.plant_code,
            }
            for a, pl in assets
        ],
        "work_orders": [
            {
                "id": str(wo.id),
                "work_order_code": wo.work_order_code,
                "status": wo.status,
                "asset_code": a.asset_code,
                "plant_name": pl.name,
            }
            for wo, pl, a in wos
        ],
        "events": [
            {
                "id": str(ev.id),
                "source_event_id": ev.source_event_id,
                "event_type": ev.event_type,
                "asset_code": ev.asset_code,
                "plant_name": pl.name,
                "processing_status": ev.processing_status,
            }
            for ev, pl in events
        ],
        "alerts": [
            {
                "id": str(al.id),
                "title": al.title,
                "severity": al.severity,
                "plant_name": pl.name,
            }
            for al, pl in alerts
        ],
    }


@router.get("/settings")
def get_settings_endpoint(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ws = get_workspace_settings(db)
    db.commit()
    return {
        "workspace_name": ws.workspace_name,
        "default_timezone": ws.default_timezone,
        "date_format": ws.date_format,
        "default_plant_id": str(ws.default_plant_id) if ws.default_plant_id else None,
        "theme_preference": ws.theme_preference,
        "event_delay_threshold_seconds": ws.event_delay_threshold_seconds,
        "long_running_wo_hours": ws.long_running_wo_hours,
        "duplicate_alert_threshold": ws.duplicate_alert_threshold,
        "quality_score_threshold": ws.quality_score_threshold,
        "retention_days": ws.retention_days,
        "updated_at": ws.updated_at.isoformat(),
    }


@router.patch("/settings")
def update_settings_endpoint(
    payload: WorkspaceSettingsUpdate,
    current_user: User = Depends(require_global_role("admin")),
    db: Session = Depends(get_db),
):
    ws = get_workspace_settings(db)
    if payload.workspace_name is not None:
        ws.workspace_name = payload.workspace_name
    if payload.default_timezone is not None:
        ws.default_timezone = payload.default_timezone
    if payload.date_format is not None:
        ws.date_format = payload.date_format
    if payload.default_plant_id is not None:
        ws.default_plant_id = uuid.UUID(payload.default_plant_id) if payload.default_plant_id else None
    if payload.theme_preference is not None:
        ws.theme_preference = payload.theme_preference
    recompute = False
    if payload.event_delay_threshold_seconds is not None and payload.event_delay_threshold_seconds != ws.event_delay_threshold_seconds:
        ws.event_delay_threshold_seconds = payload.event_delay_threshold_seconds
        recompute = True
    if payload.long_running_wo_hours is not None and payload.long_running_wo_hours != ws.long_running_wo_hours:
        ws.long_running_wo_hours = payload.long_running_wo_hours
        recompute = True
    if payload.duplicate_alert_threshold is not None:
        ws.duplicate_alert_threshold = payload.duplicate_alert_threshold
    if payload.quality_score_threshold is not None:
        ws.quality_score_threshold = payload.quality_score_threshold
    if payload.retention_days is not None:
        ws.retention_days = payload.retention_days

    if recompute:
        for pl in db.query(Plant).all():
            rebuild_plant_state(
                db,
                pl,
                delay_threshold_seconds=ws.event_delay_threshold_seconds,
                long_running_hours=ws.long_running_wo_hours,
            )

    record_audit_log(db, current_user, "UPDATE_SETTINGS", "workspace_settings", str(ws.id))
    db.commit()
    db.refresh(ws)
    return {
        "workspace_name": ws.workspace_name,
        "default_timezone": ws.default_timezone,
        "date_format": ws.date_format,
        "default_plant_id": str(ws.default_plant_id) if ws.default_plant_id else None,
        "theme_preference": ws.theme_preference,
        "event_delay_threshold_seconds": ws.event_delay_threshold_seconds,
        "long_running_wo_hours": ws.long_running_wo_hours,
        "duplicate_alert_threshold": ws.duplicate_alert_threshold,
        "quality_score_threshold": ws.quality_score_threshold,
        "retention_days": ws.retention_days,
        "updated_at": ws.updated_at.isoformat(),
    }


@router.get("/users")
def list_users(
    current_user: User = Depends(require_global_role("admin")),
    db: Session = Depends(get_db),
):
    users = db.query(User).order_by(User.created_at.asc()).all()
    return {"items": [serialize_user(db, u).model_dump() for u in users]}


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    current_user: User = Depends(require_global_role("admin")),
    db: Session = Depends(get_db),
):
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="Email already exists")
    user = User(
        name=payload.name.strip(),
        email=email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
    )
    db.add(user)
    db.flush()

    for assignment in payload.plant_assignments:
        pid = uuid.UUID(assignment["plant_id"])
        prole = assignment.get("plant_role", payload.role if payload.role != "admin" else "manager")
        db.add(UserPlantAccess(user_id=user.id, plant_id=pid, plant_role=prole))

    record_audit_log(db, current_user, "CREATE_USER", "user", str(user.id), {"email": email, "role": payload.role})
    db.commit()
    db.refresh(user)
    return serialize_user(db, user).model_dump()


@router.patch("/users/{user_id}")
def update_user(
    user_id: str,
    payload: UserUpdate,
    current_user: User = Depends(require_global_role("admin")),
    db: Session = Depends(get_db),
):
    try:
        uid = uuid.UUID(user_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="User not found")
    user = db.query(User).filter(User.id == uid).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if payload.name is not None:
        user.name = payload.name.strip()
    if payload.role is not None:
        user.role = payload.role
    if payload.is_active is not None:
        user.is_active = payload.is_active
    if payload.plant_assignments is not None:
        db.query(UserPlantAccess).filter(UserPlantAccess.user_id == user.id).delete()
        db.flush()
        for assignment in payload.plant_assignments:
            pid = uuid.UUID(assignment["plant_id"])
            prole = assignment.get("plant_role", "viewer")
            db.add(UserPlantAccess(user_id=user.id, plant_id=pid, plant_role=prole))

    record_audit_log(db, current_user, "UPDATE_USER", "user", str(user.id))
    db.commit()
    db.refresh(user)
    return serialize_user(db, user).model_dump()


@router.get("/audit-logs")
def list_audit_logs(
    limit: int = Query(default=30, ge=1, le=100),
    current_user: User = Depends(require_global_role("admin", "manager")),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(AuditLog, User)
        .outerjoin(User, User.id == AuditLog.user_id)
        .order_by(AuditLog.timestamp.desc())
        .limit(limit)
        .all()
    )
    return {
        "items": [
            {
                "id": str(al.id),
                "user_email": u.email if u else "system",
                "user_name": u.name if u else "System",
                "action": al.action,
                "entity_type": al.entity_type,
                "entity_id": al.entity_id,
                "timestamp": al.timestamp.isoformat(),
                "metadata": al.metadata_json,
            }
            for al, u in rows
        ]
    }
