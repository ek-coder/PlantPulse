import csv
from datetime import datetime, timezone
import io
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    record_audit_log,
    resolve_authorized_plant,
)
from app.core.database import get_db
from app.core.security import sign_cursor, verify_cursor
from app.models.entities import (
    EventVersion,
    Plant,
    Report,
    ReportAssetRow,
    ReportIssueRow,
    User,
)
from app.processing.ingestion import get_workspace_settings
from app.processing.replay import ReplayInputEvent, run_deterministic_replay
from app.schemas.common import ReportGenerateRequest

router = APIRouter(tags=["Reports"])


def _generate_snapshot_report(
    db: Session,
    user: User,
    plant: Plant,
    report_type: str,
    title: Optional[str],
    window_from: datetime,
    as_of: datetime,
    known_at: datetime,
) -> Report:
    if window_from > as_of:
        raise HTTPException(status_code=400, detail="window_from ('from') must be less than or equal to as_of")

    ws = get_workspace_settings(db)

    # Acquire plant advisory lock so a report snapshot observes a consistent committed view
    # even when an import is running concurrently.
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:pid))"), {"pid": str(plant.id)})

    versions = (
        db.query(EventVersion)
        .filter(
            EventVersion.plant_id == plant.id,
            EventVersion.occurred_at <= as_of,
            EventVersion.received_at <= known_at,
        )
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
        for v in versions
    ]

    replay = run_deterministic_replay(
        versions=replay_inputs,
        window_from=window_from,
        as_of=as_of,
        known_at=known_at,
        delay_threshold_seconds=ws.event_delay_threshold_seconds,
    )

    report = Report(
        plant_id=plant.id,
        report_type=report_type,
        title=title or f"{plant.name} · {report_type.replace('_', ' ').title()}",
        created_by=user.id,
        window_from=window_from,
        as_of=as_of,
        known_at=known_at,
        filters_json={
            "plant_id": str(plant.id),
            "plant_code": plant.plant_code,
            "window_from": window_from.isoformat(),
            "as_of": as_of.isoformat(),
            "known_at": known_at.isoformat(),
        },
        summary_json={
            "asset_count": len(replay.ranked_assets),
            "issue_count": len(replay.issues),
            "total_downtime_seconds": sum(a.downtime_seconds for a in replay.ranked_assets),
            "open_work_orders": sum(len(a.open_orders) for a in replay.ranked_assets),
            "work_order_count": len(replay.work_orders),
            "visible_events_count": len(replay.canonical_outcomes),
        },
        status="PUBLISHING",
    )
    db.add(report)
    db.flush()

    for idx, asset in enumerate(replay.ranked_assets, start=1):
        db.add(
            ReportAssetRow(
                report_id=report.id,
                rank=idx,
                asset_code=asset.asset_code,
                downtime_seconds=asset.downtime_seconds,
                open_orders=asset.open_orders,
                work_order_count=asset.work_order_count,
                event_count=asset.event_count,
            )
        )

    for idx, iss in enumerate(replay.issues, start=1):
        db.add(
            ReportIssueRow(
                report_id=report.id,
                seq=idx,
                event_id=iss.event_id,
                reason=iss.reason,
                asset_code=iss.asset_code,
                work_order_code=iss.work_order_code,
                details=iss.details,
            )
        )

    db.flush()
    report.status = "PUBLISHED"
    record_audit_log(
        db,
        user,
        "GENERATE_REPORT",
        "report",
        str(report.id),
        {"plant_code": plant.plant_code, "report_type": report_type},
    )
    db.commit()
    db.refresh(report)
    return report


def _serialize_report(report: Report, plant: Plant) -> dict:
    return {
        "id": str(report.id),
        "plant_id": str(plant.id),
        "plant_code": plant.plant_code,
        "plant_name": plant.name,
        "report_type": report.report_type,
        "title": report.title,
        "window_from": report.window_from.isoformat(),
        "as_of": report.as_of.isoformat(),
        "known_at": report.known_at.isoformat(),
        "filters": report.filters_json,
        "summary": report.summary_json,
        "status": report.status,
        "created_at": report.created_at.isoformat(),
    }


@router.get("/reports")
def list_reports(
    plant_id: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible = get_accessible_plant_ids(db, current_user)
    q = (
        db.query(Report, Plant)
        .join(Plant, Plant.id == Report.plant_id)
        .filter(Report.status == "PUBLISHED")
    )
    if accessible is not None:
        if not accessible:
            return {"items": [], "total": 0, "page": page, "page_size": page_size}
        q = q.filter(Report.plant_id.in_(accessible))
    if plant_id:
        pl = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(Report.plant_id == pl.id)

    total = q.count()
    rows = q.order_by(Report.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [_serialize_report(r, p) for r, p in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/reports/generate", status_code=status.HTTP_201_CREATED)
def generate_report(
    payload: ReportGenerateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant = resolve_authorized_plant(db, current_user, payload.plant_id, min_role="viewer")
    now = datetime.now(timezone.utc)
    window_from = payload.window_from or payload.from_ts or datetime(2026, 12, 30, 9, 0, 0, tzinfo=timezone.utc)
    as_of = payload.as_of or now
    known_at = payload.known_at or now
    report = _generate_snapshot_report(
        db=db,
        user=current_user,
        plant=plant,
        report_type=payload.report_type,
        title=payload.title,
        window_from=window_from.astimezone(timezone.utc),
        as_of=as_of.astimezone(timezone.utc),
        known_at=known_at.astimezone(timezone.utc),
    )
    return _serialize_report(report, plant)


@router.post("/sites/{site_id}/reports", status_code=status.HTTP_201_CREATED)
def create_site_report(
    site_id: str,
    payload: dict,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant = resolve_authorized_plant(db, current_user, site_id, min_role="viewer")
    raw_from = payload.get("from") or payload.get("window_from")
    raw_as_of = payload.get("as_of")
    raw_known_at = payload.get("known_at")
    if not raw_from or not raw_as_of or not raw_known_at:
        raise HTTPException(status_code=400, detail="from, as_of, and known_at UTC timestamps are required")
    try:
        window_from = datetime.fromisoformat(str(raw_from).replace("Z", "+00:00")).astimezone(timezone.utc)
        as_of = datetime.fromisoformat(str(raw_as_of).replace("Z", "+00:00")).astimezone(timezone.utc)
        known_at = datetime.fromisoformat(str(raw_known_at).replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid UTC timestamp: {exc}") from exc

    report = _generate_snapshot_report(
        db=db,
        user=current_user,
        plant=plant,
        report_type=payload.get("report_type", "plant_operations"),
        title=payload.get("title"),
        window_from=window_from,
        as_of=as_of,
        known_at=known_at,
    )
    return _serialize_report(report, plant)


def _resolve_authorized_report(
    db: Session,
    user: User,
    report_id: str,
    expected_site_id: Optional[str] = None,
) -> tuple[Report, Plant]:
    try:
        rid = uuid.UUID(report_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Report not found")

    row = (
        db.query(Report, Plant)
        .join(Plant, Plant.id == Report.plant_id)
        .filter(Report.id == rid, Report.status == "PUBLISHED")
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Report not found")
    report, plant = row

    if expected_site_id is not None:
        expected_plant = resolve_authorized_plant(db, user, expected_site_id, min_role="viewer")
        if expected_plant.id != plant.id:
            raise HTTPException(status_code=404, detail="Report not found")
    else:
        resolve_authorized_plant(db, user, str(plant.id), min_role="viewer")

    return report, plant


@router.get("/reports/{report_id}")
@router.get("/sites/{site_id}/reports/{report_id}")
def get_report_detail(
    report_id: str,
    site_id: Optional[str] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report, plant = _resolve_authorized_report(db, current_user, report_id, expected_site_id=site_id)
    return _serialize_report(report, plant)


@router.get("/reports/{report_id}/assets")
@router.get("/sites/{site_id}/reports/{report_id}/assets")
def get_report_assets(
    report_id: str,
    site_id: Optional[str] = None,
    limit: int = Query(default=10, ge=1, le=50),
    cursor: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report, _ = _resolve_authorized_report(db, current_user, report_id, expected_site_id=site_id)

    offset = 0
    if cursor is not None:
        try:
            data = verify_cursor(cursor, str(report.id), "assets")
            offset = data["offset"]
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    rows = (
        db.query(ReportAssetRow)
        .filter(ReportAssetRow.report_id == report.id)
        .order_by(ReportAssetRow.rank.asc())
        .offset(offset)
        .limit(limit + 1)
        .all()
    )

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor = (
        sign_cursor({"report_id": str(report.id), "list_type": "assets", "offset": offset + limit})
        if has_more
        else None
    )

    return {
        "items": [
            {
                "rank": r.rank,
                "asset_id": r.asset_code,
                "downtime_seconds": r.downtime_seconds,
                "open_orders": r.open_orders,
                "work_order_count": r.work_order_count,
                "event_count": r.event_count,
            }
            for r in page_rows
        ],
        "next_cursor": next_cursor,
    }


@router.get("/reports/{report_id}/issues")
@router.get("/sites/{site_id}/reports/{report_id}/issues")
def get_report_issues(
    report_id: str,
    site_id: Optional[str] = None,
    limit: int = Query(default=10, ge=1, le=50),
    cursor: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report, _ = _resolve_authorized_report(db, current_user, report_id, expected_site_id=site_id)

    offset = 0
    if cursor is not None:
        try:
            data = verify_cursor(cursor, str(report.id), "issues")
            offset = data["offset"]
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    rows = (
        db.query(ReportIssueRow)
        .filter(ReportIssueRow.report_id == report.id)
        .order_by(ReportIssueRow.seq.asc())
        .offset(offset)
        .limit(limit + 1)
        .all()
    )

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor = (
        sign_cursor({"report_id": str(report.id), "list_type": "issues", "offset": offset + limit})
        if has_more
        else None
    )

    return {
        "items": [
            {
                "seq": r.seq,
                "event_id": r.event_id,
                "reason": r.reason,
                "asset_id": r.asset_code,
                "work_order_id": r.work_order_code,
                "details": r.details,
            }
            for r in page_rows
        ],
        "next_cursor": next_cursor,
    }


@router.get("/reports/{report_id}/export")
def export_report(
    report_id: str,
    format: str = Query(default="csv", pattern="^(csv|pdf)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    report, plant = _resolve_authorized_report(db, current_user, report_id)
    asset_rows = (
        db.query(ReportAssetRow)
        .filter(ReportAssetRow.report_id == report.id)
        .order_by(ReportAssetRow.rank.asc())
        .all()
    )
    issue_rows = (
        db.query(ReportIssueRow)
        .filter(ReportIssueRow.report_id == report.id)
        .order_by(ReportIssueRow.seq.asc())
        .all()
    )

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["PlantPulse Report", report.title])
        writer.writerow(["Plant", f"{plant.name} ({plant.plant_code})"])
        writer.writerow(["Window From (UTC)", report.window_from.isoformat()])
        writer.writerow(["As Of (UTC)", report.as_of.isoformat()])
        writer.writerow(["Known At (UTC)", report.known_at.isoformat()])
        writer.writerow(["Generated At (UTC)", report.created_at.isoformat()])
        writer.writerow([])
        writer.writerow(["Rank", "Asset ID", "Downtime Seconds", "Open Work Orders", "Work Orders", "Events"])
        for a in asset_rows:
            writer.writerow([a.rank, a.asset_code, a.downtime_seconds, "; ".join(a.open_orders or []), a.work_order_count, a.event_count])
        writer.writerow([])
        writer.writerow(["Seq", "Event ID", "Reason", "Asset ID", "Work Order ID", "Details"])
        for iss in issue_rows:
            writer.writerow([iss.seq, iss.event_id, iss.reason, iss.asset_code or "", iss.work_order_code or "", iss.details or ""])
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename=plantpulse-report-{report.id}.csv"},
        )

    # PDF export via ReportLab
    pdf_buf = io.BytesIO()
    c = canvas.Canvas(pdf_buf, pagesize=letter)
    width, height = letter
    y = height - 50

    c.setFont("Helvetica-Bold", 16)
    c.drawString(50, y, "PlantPulse · Industrial Maintenance Intelligence")
    y -= 24
    c.setFont("Helvetica-Bold", 12)
    c.drawString(50, y, report.title)
    y -= 18
    c.setFont("Helvetica", 9)
    c.drawString(50, y, f"Report ID: {report.id}   |   Plant: {plant.name} ({plant.plant_code})")
    y -= 14
    c.drawString(50, y, f"Window: {report.window_from.isoformat()} -> {report.as_of.isoformat()}   |   Known At: {report.known_at.isoformat()}")
    y -= 14
    c.drawString(50, y, f"Generated At: {report.created_at.isoformat()}")
    y -= 24

    c.setFont("Helvetica-Bold", 11)
    c.drawString(50, y, "Asset Downtime & Open Work Orders")
    y -= 16
    c.setFont("Helvetica-Bold", 9)
    c.drawString(50, y, "Rank   Asset       Downtime (s)   Open Work Orders")
    y -= 14
    c.setFont("Helvetica", 9)
    for a in asset_rows:
        if y < 60:
            c.showPage()
            y = height - 50
        open_str = ", ".join(a.open_orders or []) or "None"
        c.drawString(50, y, f"#{a.rank:<5} {a.asset_code:<11} {a.downtime_seconds:<14} {open_str}")
        y -= 14

    y -= 16
    if y < 80:
        c.showPage()
        y = height - 50
    c.setFont("Helvetica-Bold", 11)
    c.drawString(50, y, f"Replay & Data Quality Issues ({len(issue_rows)})")
    y -= 16
    c.setFont("Helvetica", 9)
    if not issue_rows:
        c.drawString(50, y, "No issues detected for this report cutoff.")
    else:
        for iss in issue_rows:
            if y < 60:
                c.showPage()
                y = height - 50
            c.drawString(50, y, f"{iss.event_id}  |  {iss.reason}  |  {iss.asset_code or '-'} / {iss.work_order_code or '-'}")
            y -= 14

    c.save()
    pdf_buf.seek(0)
    return StreamingResponse(
        pdf_buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=plantpulse-report-{report.id}.pdf"},
    )
