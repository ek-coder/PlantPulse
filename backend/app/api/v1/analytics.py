from collections import defaultdict
from datetime import datetime, timedelta, timezone
import math
from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, Query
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

router = APIRouter(prefix="/analytics", tags=["Analytics"])


def _scope_plants(db: Session, user: User, plant_id: Optional[str]) -> Optional[List[uuid.UUID]]:
    if plant_id:
        p = resolve_authorized_plant(db, user, plant_id, min_role="viewer")
        return [p.id]
    return get_accessible_plant_ids(db, user)


def _percentile(sorted_vals: List[float], pct: float) -> Optional[float]:
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return float(sorted_vals[0])
    k = (len(sorted_vals) - 1) * (pct / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return float(sorted_vals[int(k)])
    return float(sorted_vals[f] * (c - k) + sorted_vals[c] * (k - f))


@router.get("/event-volume")
def analytics_event_volume(
    plant_id: Optional[str] = Query(default=None),
    asset_code: Optional[str] = Query(default=None),
    granularity: str = Query(default="hour", pattern="^(hour|day|week|month)$"),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"items": []}

    q = db.query(CanonicalEvent, Asset).join(Asset, Asset.id == CanonicalEvent.asset_id).filter(
        CanonicalEvent.processing_status != "CONFLICT_QUARANTINED"
    )
    if scoped is not None:
        q = q.filter(CanonicalEvent.plant_id.in_(scoped))
    if asset_code:
        q = q.filter(Asset.asset_code == asset_code)
    if date_from:
        q = q.filter(CanonicalEvent.occurred_at >= date_from)
    if date_to:
        q = q.filter(CanonicalEvent.occurred_at <= date_to)

    buckets = defaultdict(lambda: {"total": 0, "open": 0, "close": 0})
    for ev, _ in q.order_by(CanonicalEvent.occurred_at.asc()).all():
        dt = ev.occurred_at.astimezone(timezone.utc)
        if granularity == "hour":
            key = dt.strftime("%Y-%m-%d %H:00")
        elif granularity == "day":
            key = dt.strftime("%Y-%m-%d")
        elif granularity == "week":
            key = (dt - timedelta(days=dt.weekday())).strftime("%Y-%m-%d")
        else:
            key = dt.strftime("%Y-%m")
        buckets[key]["total"] += 1
        if ev.event_type == "OPEN":
            buckets[key]["open"] += 1
        elif ev.event_type == "CLOSE":
            buckets[key]["close"] += 1

    return {
        "granularity": granularity,
        "items": [{"bucket": k, **buckets[k]} for k in sorted(buckets.keys())],
    }


@router.get("/work-order-status")
def analytics_work_order_status(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"total": 0, "items": []}

    q = db.query(WorkOrder)
    if scoped is not None:
        q = q.filter(WorkOrder.plant_id.in_(scoped))
    wos = q.all()
    counts = {"OPEN": 0, "CLOSED": 0, "INCOMPLETE": 0, "CONFLICT": 0}
    for w in wos:
        counts[w.status] = counts.get(w.status, 0) + 1
    return {
        "total": len(wos),
        "items": [
            {"status": "OPEN", "label": "Open", "count": counts["OPEN"]},
            {"status": "CLOSED", "label": "Closed", "count": counts["CLOSED"]},
            {"status": "INCOMPLETE", "label": "Incomplete", "count": counts["INCOMPLETE"]},
            {"status": "CONFLICT", "label": "Conflict", "count": counts["CONFLICT"]},
        ],
    }


@router.get("/plant-comparison")
def analytics_plant_comparison(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, None)
    pq = db.query(Plant)
    if scoped is not None:
        if not scoped:
            return {"items": []}
        pq = pq.filter(Plant.id.in_(scoped))
    items = []
    for p in pq.order_by(Plant.name.asc()).all():
        total_events = (
            db.query(CanonicalEvent)
            .filter(CanonicalEvent.plant_id == p.id, CanonicalEvent.processing_status != "CONFLICT_QUARANTINED")
            .count()
        )
        active_wos = db.query(WorkOrder).filter(WorkOrder.plant_id == p.id, WorkOrder.status == "OPEN").count()
        closed_wos = db.query(WorkOrder).filter(WorkOrder.plant_id == p.id, WorkOrder.status == "CLOSED").count()
        issues = db.query(DataQualityIssue).filter(DataQualityIssue.plant_id == p.id).count()
        items.append({
            "plant_id": str(p.id),
            "plant_code": p.plant_code,
            "plant_name": p.name,
            "total_events": total_events,
            "active_work_orders": active_wos,
            "closed_work_orders": closed_wos,
            "data_quality_issues": issues,
        })
    return {"items": items}


@router.get("/asset-ranking")
def analytics_asset_ranking(
    plant_id: Optional[str] = Query(default=None),
    metric: str = Query(default="work_order_count", pattern="^(work_order_count|event_count|open_work_orders|duration_seconds)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"items": []}

    aq = db.query(Asset, Plant).join(Plant, Plant.id == Asset.plant_id)
    if scoped is not None:
        aq = aq.filter(Asset.plant_id.in_(scoped))

    items = []
    for asset, plant in aq.all():
        ev_count = (
            db.query(CanonicalEvent)
            .filter(CanonicalEvent.asset_id == asset.id, CanonicalEvent.processing_status != "CONFLICT_QUARANTINED")
            .count()
        )
        wos = db.query(WorkOrder).filter(WorkOrder.asset_id == asset.id).all()
        open_wo = sum(1 for w in wos if w.status == "OPEN")
        dur_sum = sum(w.duration_seconds for w in wos if w.status == "CLOSED" and w.duration_seconds is not None)
        val = {
            "work_order_count": len(wos),
            "event_count": ev_count,
            "open_work_orders": open_wo,
            "duration_seconds": dur_sum,
        }[metric]
        items.append({
            "asset_id": str(asset.id),
            "asset_code": asset.asset_code,
            "label": f"{asset.asset_code} ({plant.plant_code})",
            "plant_code": plant.plant_code,
            "work_order_count": len(wos),
            "event_count": ev_count,
            "open_work_orders": open_wo,
            "duration_seconds": dur_sum,
            "value": val,
        })

    items.sort(key=lambda r: (-r["value"], r["label"]))
    return {"metric": metric, "items": items}


@router.get("/duration-distribution")
def analytics_duration_distribution(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Distribution of valid completed work order durations; excludes incomplete and conflicted lifecycles."""
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"stats": None, "bins": []}

    q = db.query(WorkOrder).filter(
        WorkOrder.status == "CLOSED",
        WorkOrder.duration_seconds.isnot(None),
        WorkOrder.duration_seconds >= 0,
    )
    if scoped is not None:
        q = q.filter(WorkOrder.plant_id.in_(scoped))

    durations = sorted([w.duration_seconds for w in q.all()])
    if not durations:
        return {"stats": None, "bins": []}

    stats = {
        "count": len(durations),
        "avg_seconds": round(sum(durations) / len(durations), 1),
        "median_seconds": round(_percentile(durations, 50) or 0, 1),
        "min_seconds": durations[0],
        "max_seconds": durations[-1],
    }

    bin_defs = [
        ("0-15m", 0, 900),
        ("15-30m", 900, 1800),
        ("30-60m", 1800, 3600),
        ("1-4h", 3600, 14400),
        ("4h+", 14400, 10**12),
    ]
    bins = []
    for label, lo, hi in bin_defs:
        cnt = sum(1 for d in durations if lo <= d < hi)
        bins.append({"range": label, "count": cnt})

    return {"stats": stats, "bins": bins}


@router.get("/event-delay")
def analytics_event_delay(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"summary": None, "by_plant": [], "bins": []}

    q = db.query(CanonicalEvent, Plant).join(Plant, Plant.id == CanonicalEvent.plant_id)
    if scoped is not None:
        q = q.filter(CanonicalEvent.plant_id.in_(scoped))

    rows = q.all()
    if not rows:
        return {"summary": None, "by_plant": [], "bins": []}

    all_delays = sorted([ev.arrival_delay_seconds for ev, _ in rows])
    delayed_count = sum(1 for ev, _ in rows if ev.is_delayed)
    summary = {
        "total_events": len(all_delays),
        "delayed_count": delayed_count,
        "avg_seconds": round(sum(all_delays) / len(all_delays), 1),
        "median_seconds": round(_percentile(all_delays, 50) or 0, 1),
        "p95_seconds": round(_percentile(all_delays, 95) or 0, 1),
        "max_seconds": all_delays[-1],
    }

    by_plant_map = defaultdict(list)
    by_plant_delayed = defaultdict(int)
    for ev, pl in rows:
        by_plant_map[pl.name].append(ev.arrival_delay_seconds)
        if ev.is_delayed:
            by_plant_delayed[pl.name] += 1

    by_plant = []
    for pname, vals in sorted(by_plant_map.items()):
        svals = sorted(vals)
        by_plant.append({
            "plant_name": pname,
            "count": len(svals),
            "delayed_count": by_plant_delayed[pname],
            "min_seconds": svals[0],
            "q1_seconds": round(_percentile(svals, 25) or 0, 1),
            "median_seconds": round(_percentile(svals, 50) or 0, 1),
            "q3_seconds": round(_percentile(svals, 75) or 0, 1),
            "p95_seconds": round(_percentile(svals, 95) or 0, 1),
            "max_seconds": svals[-1],
            "avg_seconds": round(sum(svals) / len(svals), 1),
        })

    delay_bins = [
        ("<=60s", -10**9, 61),
        ("1-5m", 61, 301),
        ("5-30m", 301, 1801),
        (">30m", 1801, 10**12),
    ]
    bins = [
        {"range": label, "count": sum(1 for d in all_delays if lo <= d < hi)}
        for label, lo, hi in delay_bins
    ]

    return {"summary": summary, "by_plant": by_plant, "bins": bins}


@router.get("/activity-heatmap")
def analytics_activity_heatmap(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"items": []}

    q = db.query(CanonicalEvent).filter(CanonicalEvent.processing_status != "CONFLICT_QUARANTINED")
    if scoped is not None:
        q = q.filter(CanonicalEvent.plant_id.in_(scoped))

    counts = defaultdict(int)
    for ev in q.all():
        dt = ev.occurred_at.astimezone(timezone.utc)
        counts[(dt.strftime("%a"), dt.hour)] += 1

    items = [
        {"day": day, "hour": hour, "count": cnt}
        for (day, hour), cnt in sorted(counts.items(), key=lambda x: (x[0][0], x[0][1]))
    ]
    return {"items": items}


@router.get("/data-quality-trend")
def analytics_data_quality_trend(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"items": []}

    q = db.query(RawEvent)
    if scoped is not None:
        q = q.filter(RawEvent.plant_id.in_(scoped))

    buckets = defaultdict(lambda: {"valid": 0, "duplicate": 0, "conflict": 0, "invalid": 0})
    for rv in q.order_by(RawEvent.ingested_at.asc()).all():
        ts = rv.occurred_at or rv.ingested_at
        key = ts.astimezone(timezone.utc).strftime("%Y-%m-%d %H:00")
        if rv.validation_status == "INVALID" or rv.processing_status == "REJECTED":
            buckets[key]["invalid"] += 1
        elif rv.processing_status == "EXACT_DUPLICATE":
            buckets[key]["duplicate"] += 1
        elif rv.processing_status == "CONFLICT":
            buckets[key]["conflict"] += 1
        else:
            buckets[key]["valid"] += 1

    return {
        "items": [{"bucket": k, **buckets[k]} for k in sorted(buckets.keys())]
    }


@router.get("/lifecycle-funnel")
def analytics_lifecycle_funnel(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"stages": []}

    q = db.query(WorkOrder)
    if scoped is not None:
        q = q.filter(WorkOrder.plant_id.in_(scoped))
    wos = q.all()

    observed = len(wos)
    with_valid_open = sum(1 for w in wos if w.opened_at is not None and w.status != "CONFLICT")
    completed_valid = sum(1 for w in wos if w.status == "CLOSED")
    incomplete = sum(1 for w in wos if w.status in ("OPEN", "INCOMPLETE", "CONFLICT"))

    return {
        "stages": [
            {"stage": "Work Orders Observed", "count": observed},
            {"stage": "Valid Opening Events", "count": with_valid_open},
            {"stage": "Completed Lifecycles", "count": completed_valid},
            {"stage": "Incomplete / Open / Conflict", "count": incomplete},
        ]
    }


@router.get("/asset-timeline")
def analytics_asset_timeline(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    scoped = _scope_plants(db, current_user, plant_id)
    if scoped is not None and not scoped:
        return {"items": []}

    q = (
        db.query(WorkOrder, Asset, Plant)
        .join(Asset, Asset.id == WorkOrder.asset_id)
        .join(Plant, Plant.id == WorkOrder.plant_id)
    )
    if scoped is not None:
        q = q.filter(WorkOrder.plant_id.in_(scoped))

    items = []
    for wo, asset, plant in q.order_by(Asset.asset_code.asc(), WorkOrder.opened_at.asc().nullslast()).all():
        if wo.intervals_json:
            for iv in wo.intervals_json:
                items.append({
                    "plant_code": plant.plant_code,
                    "asset_code": asset.asset_code,
                    "asset_label": f"{asset.asset_code} ({plant.plant_code})",
                    "work_order_code": wo.work_order_code,
                    "status": wo.status,
                    "opened_at": iv.get("opened_at"),
                    "closed_at": iv.get("closed_at"),
                    "duration_seconds": iv.get("duration_seconds"),
                    "lifecycle_quality": wo.lifecycle_quality,
                })
        else:
            items.append({
                "plant_code": plant.plant_code,
                "asset_code": asset.asset_code,
                "asset_label": f"{asset.asset_code} ({plant.plant_code})",
                "work_order_code": wo.work_order_code,
                "status": wo.status,
                "opened_at": wo.opened_at.isoformat() if wo.opened_at else None,
                "closed_at": wo.closed_at.isoformat() if wo.closed_at else None,
                "duration_seconds": wo.duration_seconds,
                "lifecycle_quality": wo.lifecycle_quality,
            })

    return {"items": items}
