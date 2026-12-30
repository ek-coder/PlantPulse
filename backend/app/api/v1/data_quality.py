from collections import defaultdict
import csv
from datetime import datetime, timezone
import io
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    record_audit_log,
    resolve_authorized_plant,
)
from app.core.database import get_db
from app.models.entities import DataQualityIssue, Plant, RawEvent, User
from app.schemas.common import IssueReviewUpdate

router = APIRouter(prefix="/data-quality", tags=["Data Quality"])


@router.get("/summary")
def get_data_quality_summary(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if plant_id:
        p = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        scoped = [p.id]
    else:
        scoped = get_accessible_plant_ids(db, current_user)

    if scoped is not None and not scoped:
        return {
            "quality_score": 100.0,
            "formula": "Clean accepted records / Total ingested raw records * 100",
            "numerator": 0,
            "denominator": 0,
            "total_issues": 0,
            "by_issue_type": [],
            "by_plant": [],
            "by_severity": [],
            "trend": [],
        }

    raw_q = db.query(RawEvent)
    iss_q = db.query(DataQualityIssue, Plant).join(Plant, Plant.id == DataQualityIssue.plant_id)
    if scoped is not None:
        raw_q = raw_q.filter(RawEvent.plant_id.in_(scoped))
        iss_q = iss_q.filter(DataQualityIssue.plant_id.in_(scoped))

    raw_rows = raw_q.all()
    total_raw = len(raw_rows)
    clean_raw = sum(
        1 for r in raw_rows if r.validation_status == "VALID" and r.processing_status == "ACCEPTED"
    )
    score = round((clean_raw / total_raw) * 100.0, 1) if total_raw > 0 else 100.0

    issues = iss_q.all()
    by_type = defaultdict(int)
    by_plant = defaultdict(int)
    by_sev = defaultdict(int)
    by_status = defaultdict(int)

    for dq, pl in issues:
        by_type[dq.issue_type] += 1
        by_plant[pl.name] += 1
        by_sev[dq.severity] += 1
        by_status[dq.review_status] += 1

    trend_buckets = defaultdict(lambda: {"valid": 0, "duplicate": 0, "conflict": 0, "invalid": 0})
    for r in raw_rows:
        ts = r.occurred_at or r.ingested_at
        k = ts.astimezone(timezone.utc).strftime("%Y-%m-%d %H:00")
        if r.validation_status == "INVALID":
            trend_buckets[k]["invalid"] += 1
        elif r.processing_status == "EXACT_DUPLICATE":
            trend_buckets[k]["duplicate"] += 1
        elif r.processing_status == "CONFLICT":
            trend_buckets[k]["conflict"] += 1
        else:
            trend_buckets[k]["valid"] += 1

    return {
        "quality_score": score,
        "formula": "Clean accepted records / Total ingested raw records * 100",
        "numerator": clean_raw,
        "denominator": total_raw,
        "total_issues": len(issues),
        "open_issues": by_status["OPEN"],
        "reviewed_issues": by_status["REVIEWED"],
        "resolved_issues": by_status["RESOLVED"],
        "by_issue_type": [{"issue_type": k, "count": v} for k, v in sorted(by_type.items())],
        "by_plant": [{"plant_name": k, "count": v} for k, v in sorted(by_plant.items())],
        "by_severity": [{"severity": k, "count": v} for k, v in sorted(by_sev.items())],
        "trend": [{"bucket": k, **trend_buckets[k]} for k in sorted(trend_buckets.keys())],
    }


@router.get("/issues")
def list_data_quality_issues(
    plant_id: Optional[str] = Query(default=None),
    issue_type: Optional[str] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    review_status: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible = get_accessible_plant_ids(db, current_user)
    q = db.query(DataQualityIssue, Plant).join(Plant, Plant.id == DataQualityIssue.plant_id)
    if accessible is not None:
        if not accessible:
            return {"items": [], "total": 0, "page": page, "page_size": page_size}
        q = q.filter(DataQualityIssue.plant_id.in_(accessible))
    if plant_id:
        pl = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(DataQualityIssue.plant_id == pl.id)
    if issue_type:
        q = q.filter(DataQualityIssue.issue_type == issue_type)
    if severity:
        q = q.filter(DataQualityIssue.severity == severity.upper())
    if review_status:
        q = q.filter(DataQualityIssue.review_status == review_status.upper())
    if search:
        term = f"%{search.strip()}%"
        q = q.filter(
            or_(
                DataQualityIssue.source_event_id.ilike(term),
                DataQualityIssue.asset_code.ilike(term),
                DataQualityIssue.work_order_code.ilike(term),
                DataQualityIssue.description.ilike(term),
            )
        )

    total = q.count()
    rows = q.order_by(DataQualityIssue.created_at.desc(), DataQualityIssue.source_event_id.asc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [
            {
                "id": str(dq.id),
                "plant_id": str(pl.id),
                "plant_code": pl.plant_code,
                "plant_name": pl.name,
                "raw_event_id": str(dq.raw_event_id) if dq.raw_event_id else None,
                "source_event_id": dq.source_event_id,
                "asset_code": dq.asset_code,
                "work_order_code": dq.work_order_code,
                "issue_type": dq.issue_type,
                "severity": dq.severity,
                "description": dq.description,
                "review_status": dq.review_status,
                "review_notes": dq.review_notes,
                "created_at": dq.created_at.isoformat(),
                "resolved_at": dq.resolved_at.isoformat() if dq.resolved_at else None,
            }
            for dq, pl in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.patch("/issues/{issue_id}")
def review_data_quality_issue(
    issue_id: str,
    payload: IssueReviewUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        uid = uuid.UUID(issue_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Issue not found")
    dq = db.query(DataQualityIssue).filter(DataQualityIssue.id == uid).first()
    if not dq:
        raise HTTPException(status_code=404, detail="Issue not found")

    resolve_authorized_plant(db, current_user, str(dq.plant_id), min_role="manager")
    dq.review_status = payload.review_status
    if payload.review_notes is not None:
        dq.review_notes = payload.review_notes
    dq.reviewed_by = current_user.id
    if payload.review_status == "RESOLVED":
        dq.resolved_at = datetime.now(timezone.utc)
    elif payload.review_status == "OPEN":
        dq.resolved_at = None

    record_audit_log(
        db,
        current_user,
        "REVIEW_QUALITY_ISSUE",
        "data_quality_issue",
        str(dq.id),
        {"review_status": dq.review_status, "notes": dq.review_notes},
    )
    db.commit()
    db.refresh(dq)
    return {
        "id": str(dq.id),
        "review_status": dq.review_status,
        "review_notes": dq.review_notes,
        "resolved_at": dq.resolved_at.isoformat() if dq.resolved_at else None,
    }


@router.get("/issues/export")
def export_data_quality_issues(
    plant_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data = list_data_quality_issues(
        plant_id=plant_id,
        page=1,
        page_size=100,
        current_user=current_user,
        db=db,
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["issue_id", "plant", "event_id", "asset_id", "work_order_id", "issue_type", "severity", "review_status", "description", "created_at"])
    for item in data["items"]:
        writer.writerow([
            item["id"],
            item["plant_name"],
            item["source_event_id"] or "",
            item["asset_code"] or "",
            item["work_order_code"] or "",
            item["issue_type"],
            item["severity"],
            item["review_status"],
            item["description"],
            item["created_at"],
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=plantpulse-data-quality-issues.csv"},
    )
