from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import get_accessible_plant_ids, get_current_user, resolve_authorized_plant
from app.core.database import get_db
from app.models.entities import (
    Asset,
    CanonicalEvent,
    DataQualityIssue,
    Plant,
    RawEvent,
    User,
    WorkOrder,
)

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


def _scope_plant_ids(db: Session, user: User, plant_id: Optional[str]) -> Optional[List[uuid.UUID]]:
    if plant_id:
        plant = resolve_authorized_plant(db, user, plant_id, min_role="viewer")
        return [plant.id]
    return get_accessible_plant_ids(db, user)


@router.get("/overview")
def get_dashboard_overview(
    plant_id: Optional[str] = Query(default=None),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_ids = _scope_plant_ids(db, current_user, plant_id)
    if scoped_ids is not None and len(scoped_ids) == 0:
        return {
            "total_plants": 0,
            "monitored_assets": 0,
            "active_work_orders": 0,
            "completed_work_orders": 0,
            "incomplete_work_orders": 0,
            "conflict_work_orders": 0,
            "total_events": 0,
            "data_quality_score": 100.0,
            "quality_numerator": 0,
            "quality_denominator": 0,
            "comparisons": {},
            "sparklines": {"events": [], "open_events": [], "close_events": []},
            "last_updated_at": datetime.now(timezone.utc).isoformat(),
        }

    plant_q = db.query(Plant)
    if scoped_ids is not None:
        plant_q = plant_q.filter(Plant.id.in_(scoped_ids))
    total_plants = plant_q.count()

    asset_q = db.query(Asset)
    if scoped_ids is not None:
        asset_q = asset_q.filter(Asset.plant_id.in_(scoped_ids))
    monitored_assets = asset_q.count()

    wo_q = db.query(WorkOrder)
    if scoped_ids is not None:
        wo_q = wo_q.filter(WorkOrder.plant_id.in_(scoped_ids))
    if date_from:
        wo_q = wo_q.filter((WorkOrder.opened_at >= date_from) | (WorkOrder.closed_at >= date_from))
    if date_to:
        wo_q = wo_q.filter((WorkOrder.opened_at <= date_to) | (WorkOrder.closed_at <= date_to))

    wos = wo_q.all()
    active_wo = sum(1 for w in wos if w.status == "OPEN")
    completed_wo = sum(1 for w in wos if w.status == "CLOSED")
    incomplete_wo = sum(1 for w in wos if w.status == "INCOMPLETE")
    conflict_wo = sum(1 for w in wos if w.status == "CONFLICT")

    ev_q = db.query(CanonicalEvent).filter(
        CanonicalEvent.processing_status != "CONFLICT_QUARANTINED"
    )
    if scoped_ids is not None:
        ev_q = ev_q.filter(CanonicalEvent.plant_id.in_(scoped_ids))
    if date_from:
        ev_q = ev_q.filter(CanonicalEvent.occurred_at >= date_from)
    if date_to:
        ev_q = ev_q.filter(CanonicalEvent.occurred_at <= date_to)

    events = ev_q.order_by(CanonicalEvent.occurred_at.asc()).all()
    total_events = len(events)

    raw_q = db.query(RawEvent)
    if scoped_ids is not None:
        raw_q = raw_q.filter(RawEvent.plant_id.in_(scoped_ids))
    if date_from:
        raw_q = raw_q.filter((RawEvent.occurred_at >= date_from) | (RawEvent.occurred_at.is_(None)))
    if date_to:
        raw_q = raw_q.filter((RawEvent.occurred_at <= date_to) | (RawEvent.occurred_at.is_(None)))
    raw_rows = raw_q.all()
    raw_total = len(raw_rows)
    raw_clean = sum(
        1 for r in raw_rows if r.validation_status == "VALID" and r.processing_status == "ACCEPTED"
    )
    dq_score = round((raw_clean / raw_total) * 100.0, 1) if raw_total > 0 else 100.0

    # Genuine sparkline buckets (by hour/day depending on span)
    buckets_total = defaultdict(int)
    buckets_open = defaultdict(int)
    buckets_close = defaultdict(int)
    if events:
        span_seconds = (events[-1].occurred_at - events[0].occurred_at).total_seconds()
        fmt = "%Y-%m-%d %H:00" if span_seconds <= 172800 else "%Y-%m-%d"
        for ev in events:
            b = ev.occurred_at.strftime(fmt)
            buckets_total[b] += 1
            if ev.event_type == "OPEN":
                buckets_open[b] += 1
            else:
                buckets_close[b] += 1

    sorted_keys = sorted(buckets_total.keys())
    spark_events = [{"label": k, "value": buckets_total[k]} for k in sorted_keys]
    spark_open = [{"label": k, "value": buckets_open[k]} for k in sorted_keys]
    spark_close = [{"label": k, "value": buckets_close[k]} for k in sorted_keys]

    # Genuine previous-period comparison only when date_from and date_to are both specified and previous period has events
    comparisons = {}
    if date_from and date_to and date_to > date_from:
        delta = date_to - date_from
        prev_from = date_from - delta
        prev_to = date_from
        prev_ev_q = db.query(func.count(CanonicalEvent.id)).filter(
            CanonicalEvent.processing_status != "CONFLICT_QUARANTINED",
            CanonicalEvent.occurred_at >= prev_from,
            CanonicalEvent.occurred_at < prev_to,
        )
        if scoped_ids is not None:
            prev_ev_q = prev_ev_q.filter(CanonicalEvent.plant_id.in_(scoped_ids))
        prev_events = prev_ev_q.scalar() or 0
        if prev_events > 0:
            comparisons["total_events_pct"] = round(((total_events - prev_events) / prev_events) * 100.0, 1)

    last_ingested = db.query(func.max(RawEvent.ingested_at))
    if scoped_ids is not None:
        last_ingested = last_ingested.filter(RawEvent.plant_id.in_(scoped_ids))
    last_ts = last_ingested.scalar() or datetime.now(timezone.utc)

    return {
        "total_plants": total_plants,
        "monitored_assets": monitored_assets,
        "active_work_orders": active_wo,
        "completed_work_orders": completed_wo,
        "incomplete_work_orders": incomplete_wo,
        "conflict_work_orders": conflict_wo,
        "total_work_orders": len(wos),
        "total_events": total_events,
        "data_quality_score": dq_score,
        "quality_numerator": raw_clean,
        "quality_denominator": raw_total,
        "comparisons": comparisons,
        "sparklines": {
            "events": spark_events,
            "open_events": spark_open,
            "close_events": spark_close,
        },
        "last_updated_at": last_ts.isoformat(),
    }


@router.get("/activity")
def get_dashboard_activity(
    plant_id: Optional[str] = Query(default=None),
    granularity: str = Query(default="hour", pattern="^(hour|day|week|month)$"),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_ids = _scope_plant_ids(db, current_user, plant_id)
    if scoped_ids is not None and len(scoped_ids) == 0:
        return {"granularity": granularity, "items": []}

    q = db.query(CanonicalEvent).filter(
        CanonicalEvent.processing_status != "CONFLICT_QUARANTINED"
    )
    if scoped_ids is not None:
        q = q.filter(CanonicalEvent.plant_id.in_(scoped_ids))
    if date_from:
        q = q.filter(CanonicalEvent.occurred_at >= date_from)
    if date_to:
        q = q.filter(CanonicalEvent.occurred_at <= date_to)

    events = q.order_by(CanonicalEvent.occurred_at.asc()).all()
    buckets = defaultdict(lambda: {"open": 0, "close": 0, "total": 0})

    for ev in events:
        dt = ev.occurred_at.astimezone(timezone.utc)
        if granularity == "hour":
            key = dt.strftime("%Y-%m-%dT%H:00:00Z")
        elif granularity == "day":
            key = dt.strftime("%Y-%m-%d")
        elif granularity == "week":
            monday = dt - timedelta(days=dt.weekday())
            key = monday.strftime("%Y-%m-%d")
        else:
            key = dt.strftime("%Y-%m")
        buckets[key]["total"] += 1
        if ev.event_type == "OPEN":
            buckets[key]["open"] += 1
        elif ev.event_type == "CLOSE":
            buckets[key]["close"] += 1

    items = [
        {"bucket": k, "open": buckets[k]["open"], "close": buckets[k]["close"], "total": buckets[k]["total"]}
        for k in sorted(buckets.keys())
    ]
    return {"granularity": granularity, "items": items}


@router.get("/plant-comparison")
def get_dashboard_plant_comparison(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible_ids = get_accessible_plant_ids(db, current_user)
    pq = db.query(Plant)
    if accessible_ids is not None:
        if not accessible_ids:
            return {"items": []}
        pq = pq.filter(Plant.id.in_(accessible_ids))
    plants = pq.order_by(Plant.name.asc()).all()

    items = []
    for p in plants:
        total_wos = db.query(func.count(WorkOrder.id)).filter(WorkOrder.plant_id == p.id).scalar() or 0
        open_wos = db.query(func.count(WorkOrder.id)).filter(WorkOrder.plant_id == p.id, WorkOrder.status == "OPEN").scalar() or 0
        closed_wos = db.query(func.count(WorkOrder.id)).filter(WorkOrder.plant_id == p.id, WorkOrder.status == "CLOSED").scalar() or 0
        total_events = (
            db.query(func.count(CanonicalEvent.id))
            .filter(CanonicalEvent.plant_id == p.id, CanonicalEvent.processing_status != "CONFLICT_QUARANTINED")
            .scalar()
            or 0
        )
        open_issues = (
            db.query(func.count(DataQualityIssue.id))
            .filter(DataQualityIssue.plant_id == p.id, DataQualityIssue.review_status == "OPEN")
            .scalar()
            or 0
        )
        items.append({
            "plant_id": str(p.id),
            "plant_code": p.plant_code,
            "plant_name": p.name,
            "total_work_orders": total_wos,
            "open_work_orders": open_wos,
            "closed_work_orders": closed_wos,
            "total_events": total_events,
            "quality_issues": open_issues,
        })
    return {"items": items}


@router.get("/top-assets")
def get_dashboard_top_assets(
    plant_id: Optional[str] = Query(default=None),
    metric: str = Query(default="event_count", pattern="^(event_count|work_order_count|active_work_orders|completed_work_orders)$"),
    limit: int = Query(default=8, ge=1, le=25),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_ids = _scope_plant_ids(db, current_user, plant_id)
    if scoped_ids is not None and len(scoped_ids) == 0:
        return {"metric": metric, "items": []}

    aq = db.query(Asset, Plant).join(Plant, Plant.id == Asset.plant_id)
    if scoped_ids is not None:
        aq = aq.filter(Asset.plant_id.in_(scoped_ids))

    rows = []
    for asset, plant in aq.all():
        ev_count = (
            db.query(func.count(CanonicalEvent.id))
            .filter(CanonicalEvent.asset_id == asset.id, CanonicalEvent.processing_status != "CONFLICT_QUARANTINED")
            .scalar()
            or 0
        )
        wos = db.query(WorkOrder).filter(WorkOrder.asset_id == asset.id).all()
        wo_count = len(wos)
        active_wo = sum(1 for w in wos if w.status == "OPEN")
        closed_wo = sum(1 for w in wos if w.status == "CLOSED")
        val = {
            "event_count": ev_count,
            "work_order_count": wo_count,
            "active_work_orders": active_wo,
            "completed_work_orders": closed_wo,
        }[metric]
        rows.append({
            "asset_id": str(asset.id),
            "asset_code": asset.asset_code,
            "label": f"{asset.asset_code} ({plant.plant_code})",
            "plant_code": plant.plant_code,
            "plant_name": plant.name,
            "event_count": ev_count,
            "work_order_count": wo_count,
            "active_work_orders": active_wo,
            "completed_work_orders": closed_wo,
            "value": val,
        })

    rows.sort(key=lambda r: (-r["value"], r["label"]))
    return {"metric": metric, "items": rows[:limit]}


@router.get("/recent-events")
def get_dashboard_recent_events(
    plant_id: Optional[str] = Query(default=None),
    limit: int = Query(default=15, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped_ids = _scope_plant_ids(db, current_user, plant_id)
    if scoped_ids is not None and len(scoped_ids) == 0:
        return {"items": []}

    q = db.query(RawEvent, Plant).join(Plant, Plant.id == RawEvent.plant_id)
    if scoped_ids is not None:
        q = q.filter(RawEvent.plant_id.in_(scoped_ids))

    rows = q.order_by(RawEvent.occurred_at.desc().nullslast(), RawEvent.ingested_at.desc()).limit(limit).all()
    return {
        "items": [
            {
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
                "is_delayed": rv.is_delayed,
                "is_out_of_order": rv.is_out_of_order,
                "validation_status": rv.validation_status,
                "processing_status": rv.processing_status,
            }
            for rv, pl in rows
        ]
    }
