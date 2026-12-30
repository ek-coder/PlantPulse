from collections import defaultdict
from datetime import datetime, timezone
from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    record_audit_log,
    resolve_authorized_plant,
)
from app.core.database import get_db
from app.models.entities import (
    Alert,
    Asset,
    CanonicalEvent,
    DataQualityIssue,
    Plant,
    User,
    WorkOrder,
)
from app.processing.ingestion import get_workspace_settings

router = APIRouter(prefix="/alerts", tags=["Alerts & Insights"])


@router.get("")
def list_alerts(
    plant_id: Optional[str] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    unread_only: bool = Query(default=False),
    search: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible = get_accessible_plant_ids(db, current_user)
    q = db.query(Alert, Plant).join(Plant, Plant.id == Alert.plant_id)
    if accessible is not None:
        if not accessible:
            return {"items": [], "total": 0, "unread_count": 0, "page": page, "page_size": page_size}
        q = q.filter(Alert.plant_id.in_(accessible))
    if plant_id:
        pl = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(Alert.plant_id == pl.id)
    if severity:
        q = q.filter(Alert.severity == severity.upper())
    if search:
        term = f"%{search.strip()}%"
        q = q.filter(or_(Alert.title.ilike(term), Alert.message.ilike(term), Alert.alert_type.ilike(term)))

    unread_count = q.filter(Alert.is_read.is_(False)).count()
    if unread_only:
        q = q.filter(Alert.is_read.is_(False))

    total = q.count()
    rows = q.order_by(Alert.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()

    return {
        "unread_count": unread_count,
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": str(al.id),
                "plant_id": str(pl.id),
                "plant_code": pl.plant_code,
                "plant_name": pl.name,
                "related_entity_type": al.related_entity_type,
                "related_entity_id": al.related_entity_id,
                "alert_type": al.alert_type,
                "severity": al.severity,
                "title": al.title,
                "message": al.message,
                "is_read": al.is_read,
                "acknowledged_at": al.acknowledged_at.isoformat() if al.acknowledged_at else None,
                "created_at": al.created_at.isoformat(),
            }
            for al, pl in rows
        ],
    }


@router.get("/insights")
def get_operational_insights(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Generates deterministic, rule-based operational insights solely from persisted records."""
    if plant_id:
        p = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        scoped = [p.id]
    else:
        scoped = get_accessible_plant_ids(db, current_user)

    if scoped is not None and not scoped:
        return {"items": []}

    ws = get_workspace_settings(db)
    insights: List[dict] = []

    pq = db.query(Plant)
    if scoped is not None:
        pq = pq.filter(Plant.id.in_(scoped))
    plants = pq.all()

    # 1. Plant with highest active work orders
    plant_open_counts = []
    for pl in plants:
        cnt = db.query(func.count(WorkOrder.id)).filter(WorkOrder.plant_id == pl.id, WorkOrder.status == "OPEN").scalar() or 0
        if cnt > 0:
            plant_open_counts.append((cnt, pl))
    if plant_open_counts:
        plant_open_counts.sort(key=lambda x: (-x[0], x[1].name))
        top_cnt, top_pl = plant_open_counts[0]
        insights.append({
            "id": f"insight-top-open-{top_pl.plant_code}",
            "category": "Workload Concentration",
            "severity": "INFO",
            "plant_id": str(top_pl.id),
            "plant_name": top_pl.name,
            "message": f"{top_pl.name} has the highest number of active work orders ({top_cnt} currently OPEN).",
            "link": f"/work-orders?plant_id={top_pl.id}&status=OPEN",
        })

    # 2. Repeated maintenance activity on individual assets (>= 2 work orders)
    aq = db.query(Asset, Plant).join(Plant, Plant.id == Asset.plant_id)
    if scoped is not None:
        aq = aq.filter(Asset.plant_id.in_(scoped))
    for asset, pl in aq.all():
        wo_cnt = db.query(func.count(WorkOrder.id)).filter(WorkOrder.asset_id == asset.id).scalar() or 0
        if wo_cnt >= 2:
            insights.append({
                "id": f"insight-asset-repeat-{pl.plant_code}-{asset.asset_code}",
                "category": "Repeated Maintenance",
                "severity": "WARNING",
                "plant_id": str(pl.id),
                "plant_name": pl.name,
                "message": f"Asset {asset.asset_code} ({pl.name}) has repeated maintenance activity ({wo_cnt} work orders recorded).",
                "link": f"/assets/{asset.id}",
            })

    # 3. Unmatched CLOSE / OPEN or Conflicts
    dq_q = db.query(DataQualityIssue, Plant).join(Plant, Plant.id == DataQualityIssue.plant_id)
    if scoped is not None:
        dq_q = dq_q.filter(DataQualityIssue.plant_id.in_(scoped))
    conflict_counts = defaultdict(int)
    unmatched_close_counts = defaultdict(int)
    for dq, pl in dq_q.all():
        if dq.issue_type == "id_conflict":
            conflict_counts[pl] += 1
        elif dq.issue_type == "not_open":
            unmatched_close_counts[pl] += 1

    for pl, cnt in conflict_counts.items():
        insights.append({
            "id": f"insight-conflict-{pl.plant_code}",
            "category": "Identifier Integrity",
            "severity": "CRITICAL",
            "plant_id": str(pl.id),
            "plant_name": pl.name,
            "message": f"{pl.name} has {cnt} conflicting event identifier(s) quarantined for manual review.",
            "link": f"/data-quality?plant_id={pl.id}&issue_type=id_conflict",
        })

    for pl, cnt in unmatched_close_counts.items():
        insights.append({
            "id": f"insight-unmatched-close-{pl.plant_code}",
            "category": "Lifecycle Anomaly",
            "severity": "WARNING",
            "plant_id": str(pl.id),
            "plant_name": pl.name,
            "message": f"{pl.name} recorded {cnt} CLOSE event(s) without a preceding OPEN event.",
            "link": f"/data-quality?plant_id={pl.id}&issue_type=not_open",
        })

    # 4. Event arrival delay threshold exceedance
    ev_q = db.query(CanonicalEvent, Plant).join(Plant, Plant.id == CanonicalEvent.plant_id).filter(CanonicalEvent.is_delayed.is_(True))
    if scoped is not None:
        ev_q = ev_q.filter(CanonicalEvent.plant_id.in_(scoped))
    delayed_rows = ev_q.all()
    if delayed_rows:
        max_delay = max(ev.arrival_delay_seconds for ev, _ in delayed_rows)
        insights.append({
            "id": "insight-delayed-events",
            "category": "Ingestion Latency",
            "severity": "WARNING",
            "plant_id": None,
            "plant_name": "Selected Scope",
            "message": f"{len(delayed_rows)} event(s) exceeded the {ws.event_delay_threshold_seconds}s arrival delay threshold (max delay {max_delay}s).",
            "link": "/events?delayed_only=true",
        })

    return {"items": insights}


@router.patch("/{alert_id}/read")
def mark_alert_read(
    alert_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        uid = uuid.UUID(alert_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Alert not found")
    al = db.query(Alert).filter(Alert.id == uid).first()
    if not al:
        raise HTTPException(status_code=404, detail="Alert not found")
    resolve_authorized_plant(db, current_user, str(al.plant_id), min_role="viewer")
    al.is_read = True
    db.commit()
    return {"id": str(al.id), "is_read": True}


@router.patch("/{alert_id}/acknowledge")
def acknowledge_alert(
    alert_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        uid = uuid.UUID(alert_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Alert not found")
    al = db.query(Alert).filter(Alert.id == uid).first()
    if not al:
        raise HTTPException(status_code=404, detail="Alert not found")
    resolve_authorized_plant(db, current_user, str(al.plant_id), min_role="manager")
    al.is_read = True
    al.acknowledged_at = datetime.now(timezone.utc)
    al.acknowledged_by = current_user.id
    record_audit_log(db, current_user, "ACKNOWLEDGE_ALERT", "alert", str(al.id))
    db.commit()
    return {
        "id": str(al.id),
        "is_read": True,
        "acknowledged_at": al.acknowledged_at.isoformat(),
    }
