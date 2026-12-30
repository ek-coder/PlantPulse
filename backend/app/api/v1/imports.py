import csv
import io
import json
from typing import Dict, Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import (
    get_accessible_plant_ids,
    get_current_user,
    record_audit_log,
    resolve_authorized_plant,
)
from app.core.config import get_settings
from app.core.database import get_db
from app.models.entities import ImportBatch, Plant, User
from app.processing.ingestion import (
    ValidationAbortError,
    get_workspace_settings,
    ingest_rows_for_plant,
)
from app.processing.parser import (
    parse_file_content,
    suggest_column_mapping,
    validate_and_normalize_rows,
)

router = APIRouter(tags=["Imports"])
settings = get_settings()
MAX_FILE_BYTES = 15 * 1024 * 1024  # 15 MB


def _read_upload_bytes(upload: UploadFile) -> bytes:
    content = upload.file.read()
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 15 MB limit")
    return content


def _parse_mapping_json(mapping_json: Optional[str]) -> Optional[Dict[str, str]]:
    if not mapping_json:
        return None
    try:
        parsed = json.loads(mapping_json)
        if not isinstance(parsed, dict):
            raise ValueError("column_mapping must be a JSON object")
        return {str(k): str(v) for k, v in parsed.items() if v}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid column_mapping: {exc}") from exc


@router.post("/imports/preview")
def preview_import(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    content = _read_upload_bytes(file)
    try:
        fmt, headers, rows = parse_file_content(file.filename or "upload.csv", content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    suggested = suggest_column_mapping(headers)
    return {
        "filename": file.filename,
        "file_format": fmt,
        "total_rows": len(rows),
        "headers": headers,
        "suggested_mapping": suggested,
        "preview_rows": rows[:50],
    }


@router.post("/imports/validate")
def validate_import(
    plant_id: str = Form(...),
    column_mapping: Optional[str] = Form(default=None),
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    plant = resolve_authorized_plant(db, current_user, plant_id, min_role="manager")
    content = _read_upload_bytes(file)
    mapping = _parse_mapping_json(column_mapping)
    try:
        fmt, headers, rows = parse_file_content(file.filename or "upload.csv", content)
        parsed = validate_and_normalize_rows(
            plant_id_str=str(plant.id),
            rows=rows,
            column_mapping=mapping or suggest_column_mapping(headers),
            expected_plant_code=plant.plant_code,
            max_rows=settings.MAX_IMPORT_ROWS,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    ws_settings = get_workspace_settings(db)
    delay_threshold = ws_settings.event_delay_threshold_seconds

    valid_rows = [r for r in parsed if r.validation_status == "VALID"]
    invalid_rows = [r for r in parsed if r.validation_status == "INVALID"]
    delayed_count = sum(1 for r in valid_rows if (r.arrival_delay_seconds or 0) > delay_threshold)

    return {
        "plant_id": str(plant.id),
        "plant_code": plant.plant_code,
        "plant_name": plant.name,
        "filename": file.filename,
        "file_format": fmt,
        "total_records": len(parsed),
        "valid_records": len(valid_rows),
        "invalid_records": len(invalid_rows),
        "delayed_records": delayed_count,
        "errors": [
            {
                "row_number": r.row_number,
                "event_id": r.source_event_id,
                "errors": r.validation_errors,
            }
            for r in invalid_rows[:200]
        ],
    }


def _execute_import_impl(
    db: Session,
    user: User,
    plant_id: str,
    file: UploadFile,
    column_mapping: Optional[str],
    strict_atomic: bool,
    max_rows: int,
):
    plant = resolve_authorized_plant(db, user, plant_id, min_role="manager")
    content = _read_upload_bytes(file)
    mapping = _parse_mapping_json(column_mapping)
    try:
        fmt, headers, rows = parse_file_content(file.filename or "upload.csv", content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    effective_mapping = mapping or suggest_column_mapping(headers)
    try:
        batch, error_summary = ingest_rows_for_plant(
            db=db,
            plant=plant,
            filename=file.filename or "upload.csv",
            file_format=fmt,
            raw_rows=rows,
            user=user,
            column_mapping=effective_mapping,
            strict_atomic=strict_atomic,
            max_rows=max_rows,
        )
        record_audit_log(
            db,
            user,
            "IMPORT_EVENTS",
            "import_batch",
            str(batch.id),
            {
                "plant_code": plant.plant_code,
                "filename": batch.filename,
                "total_records": batch.total_records,
                "accepted_records": batch.accepted_records,
                "duplicate_records": batch.duplicate_records,
                "conflict_records": batch.conflict_records,
                "rejected_records": batch.rejected_records,
            },
        )
        db.commit()
        db.refresh(batch)
    except ValidationAbortError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": exc.message, "errors": exc.errors},
        )
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    return {
        "id": str(batch.id),
        "plant_id": str(plant.id),
        "plant_code": plant.plant_code,
        "plant_name": plant.name,
        "filename": batch.filename,
        "file_format": batch.file_format,
        "uploaded_at": batch.uploaded_at.isoformat(),
        "status": batch.status,
        "total_records": batch.total_records,
        "valid_records": batch.valid_records,
        "accepted_records": batch.accepted_records,
        "duplicate_records": batch.duplicate_records,
        "conflict_records": batch.conflict_records,
        "rejected_records": batch.rejected_records,
        "delayed_records": batch.delayed_records,
        "out_of_order_records": batch.out_of_order_records,
        "errors": error_summary,
    }


@router.post("/imports/execute", status_code=status.HTTP_201_CREATED)
def execute_import(
    plant_id: str = Form(...),
    column_mapping: Optional[str] = Form(default=None),
    strict_atomic: bool = Form(default=True),
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _execute_import_impl(
        db=db,
        user=current_user,
        plant_id=plant_id,
        file=file,
        column_mapping=column_mapping,
        strict_atomic=strict_atomic,
        max_rows=settings.MAX_IMPORT_ROWS,
    )


@router.post("/sites/{site_id}/imports", status_code=status.HTTP_201_CREATED)
def execute_site_import(
    site_id: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Strict atomic CSV/XLSX/JSON plant import endpoint (max 1000 rows, atomic rollback on any invalid row)."""
    return _execute_import_impl(
        db=db,
        user=current_user,
        plant_id=site_id,
        file=file,
        column_mapping=None,
        strict_atomic=True,
        max_rows=1000,
    )


@router.get("/imports")
def list_imports(
    plant_id: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    accessible_ids = get_accessible_plant_ids(db, current_user)
    q = db.query(ImportBatch, Plant).join(Plant, Plant.id == ImportBatch.plant_id)
    if accessible_ids is not None:
        if not accessible_ids:
            return {"items": [], "total": 0, "page": page, "page_size": page_size}
        q = q.filter(ImportBatch.plant_id.in_(accessible_ids))
    if plant_id:
        plant = resolve_authorized_plant(db, current_user, plant_id, min_role="viewer")
        q = q.filter(ImportBatch.plant_id == plant.id)

    total = q.count()
    rows = q.order_by(ImportBatch.uploaded_at.desc()).offset((page - 1) * page_size).limit(page_size).all()

    return {
        "items": [
            {
                "id": str(b.id),
                "plant_id": str(p.id),
                "plant_code": p.plant_code,
                "plant_name": p.name,
                "filename": b.filename,
                "file_format": b.file_format,
                "uploaded_at": b.uploaded_at.isoformat(),
                "total_records": b.total_records,
                "valid_records": b.valid_records,
                "accepted_records": b.accepted_records,
                "duplicate_records": b.duplicate_records,
                "conflict_records": b.conflict_records,
                "rejected_records": b.rejected_records,
                "delayed_records": b.delayed_records,
                "out_of_order_records": b.out_of_order_records,
                "status": b.status,
            }
            for b, p in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/imports/{batch_id}")
def get_import_detail(
    batch_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        uid = uuid.UUID(batch_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Import batch not found")
    row = db.query(ImportBatch, Plant).join(Plant, Plant.id == ImportBatch.plant_id).filter(ImportBatch.id == uid).first()
    if not row:
        raise HTTPException(status_code=404, detail="Import batch not found")
    b, p = row
    resolve_authorized_plant(db, current_user, str(p.id), min_role="viewer")
    return {
        "id": str(b.id),
        "plant_id": str(p.id),
        "plant_code": p.plant_code,
        "plant_name": p.name,
        "filename": b.filename,
        "file_format": b.file_format,
        "uploaded_at": b.uploaded_at.isoformat(),
        "total_records": b.total_records,
        "valid_records": b.valid_records,
        "accepted_records": b.accepted_records,
        "duplicate_records": b.duplicate_records,
        "conflict_records": b.conflict_records,
        "rejected_records": b.rejected_records,
        "delayed_records": b.delayed_records,
        "out_of_order_records": b.out_of_order_records,
        "status": b.status,
        "errors": b.error_summary_json or [],
    }


@router.get("/imports/{batch_id}/errors")
def download_import_errors(
    batch_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    detail = get_import_detail(batch_id, current_user, db)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["row_number", "event_id", "errors"])
    for err in detail["errors"]:
        writer.writerow([err.get("row_number"), err.get("event_id") or "", "; ".join(err.get("errors", []))])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=import-{batch_id}-errors.csv"},
    )
