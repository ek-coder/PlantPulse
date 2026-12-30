import csv
import hashlib
import io
import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from openpyxl import load_workbook

REQUIRED_CANONICAL_FIELDS = [
    "event_id",
    "asset_id",
    "work_order_id",
    "type",
    "occurred_at",
    "received_at",
]

UTC_WHOLE_SECOND_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|\+00:00)$"
)


@dataclass
class ParsedRowResult:
    row_number: int
    raw_payload: Dict[str, Any]
    source_event_id: Optional[str]
    asset_code: Optional[str]
    work_order_code: Optional[str]
    event_type: Optional[str]
    occurred_at: Optional[datetime]
    received_at: Optional[datetime]
    payload_hash: Optional[str]
    validation_status: str  # VALID | INVALID
    validation_errors: List[str]
    arrival_delay_seconds: Optional[int]


def detect_file_format(filename: str) -> str:
    lower = (filename or "").lower()
    if lower.endswith(".csv"):
        return "csv"
    if lower.endswith(".xlsx") or lower.endswith(".xls"):
        return "xlsx"
    if lower.endswith(".json"):
        return "json"
    raise ValueError("Unsupported file format. Supported formats: CSV, XLSX, JSON.")


def parse_file_content(filename: str, content: bytes) -> Tuple[str, List[str], List[Dict[str, Any]]]:
    fmt = detect_file_format(filename)
    if fmt == "csv":
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValueError("CSV file must be UTF-8 encoded")
        reader = csv.DictReader(io.StringIO(text))
        if not reader.fieldnames:
            raise ValueError("CSV file is missing a header row")
        headers = [h.strip() if h is not None else "" for h in reader.fieldnames]
        rows: List[Dict[str, Any]] = []
        for raw_row in reader:
            if None in raw_row:
                raise ValueError("Malformed CSV row: extra columns detected beyond header")
            cleaned = {
                (k.strip() if k is not None else ""): (v.strip() if isinstance(v, str) else v)
                for k, v in raw_row.items()
            }
            # Skip completely blank trailing lines
            if all(val is None or str(val).strip() == "" for val in cleaned.values()):
                continue
            rows.append(cleaned)
        return fmt, headers, rows

    if fmt == "xlsx":
        try:
            wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        except Exception as exc:
            raise ValueError(f"Failed to read XLSX workbook: {exc}") from exc
        ws = wb.active
        rows_iter = ws.iter_rows(values_only=True)
        try:
            header_row = next(rows_iter)
        except StopIteration:
            raise ValueError("XLSX worksheet is empty")
        headers = [str(h).strip() if h is not None else "" for h in header_row]
        if not any(headers):
            raise ValueError("XLSX header row is empty")
        rows = []
        for raw_values in rows_iter:
            if raw_values is None or all(v is None or str(v).strip() == "" for v in raw_values):
                continue
            row_dict: Dict[str, Any] = {}
            for idx, header in enumerate(headers):
                if not header:
                    continue
                val = raw_values[idx] if idx < len(raw_values) else None
                if isinstance(val, datetime):
                    if val.tzinfo is None:
                        val = val.replace(tzinfo=timezone.utc)
                    else:
                        val = val.astimezone(timezone.utc)
                    val = val.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")
                elif val is not None:
                    val = str(val).strip()
                row_dict[header] = val
            rows.append(row_dict)
        return fmt, headers, rows

    # JSON
    try:
        parsed = json.loads(content.decode("utf-8"))
    except Exception as exc:
        raise ValueError(f"Invalid JSON payload: {exc}") from exc
    if isinstance(parsed, dict) and "events" in parsed and isinstance(parsed["events"], list):
        parsed = parsed["events"]
    if not isinstance(parsed, list):
        raise ValueError("JSON import must be an array of event objects or an object with an 'events' array")
    headers_set: List[str] = []
    seen = set()
    rows = []
    for item in parsed:
        if not isinstance(item, dict):
            raise ValueError("Each item in JSON import must be an object")
        for k in item.keys():
            if k not in seen:
                seen.add(k)
                headers_set.append(str(k))
        rows.append({str(k): (v.strip() if isinstance(v, str) else v) for k, v in item.items()})
    return fmt, headers_set, rows


def suggest_column_mapping(headers: List[str]) -> Dict[str, str]:
    normalized = {h.lower().strip(): h for h in headers if h}
    aliases = {
        "event_id": ["event_id", "eventid", "id", "source_event_id"],
        "asset_id": ["asset_id", "assetid", "asset", "asset_code", "equipment_id"],
        "work_order_id": ["work_order_id", "workorderid", "work_order", "wo_id", "order_id"],
        "type": ["type", "event_type", "action", "status"],
        "occurred_at": ["occurred_at", "occurredat", "event_time", "timestamp"],
        "received_at": ["received_at", "receivedat", "ingested_at", "receipt_time"],
        "plant_id": ["plant_id", "plantid", "plant", "plant_code", "site_id"],
    }
    mapping: Dict[str, str] = {}
    for target, candidates in aliases.items():
        for cand in candidates:
            if cand in normalized:
                mapping[target] = normalized[cand]
                break
    return mapping


def parse_utc_whole_second(value: Any) -> Tuple[Optional[datetime], Optional[str]]:
    if value is None or str(value).strip() == "":
        return None, "Timestamp is required"
    text = str(value).strip()
    if not UTC_WHOLE_SECOND_RE.match(text):
        return None, f"Timestamp '{text}' must be UTC ISO-8601 at whole-second precision (e.g. 2026-12-30T09:00:00Z)"
    try:
        normalized = text[:-1] + "+00:00" if text.endswith("Z") else text
        dt = datetime.fromisoformat(normalized)
        dt = dt.astimezone(timezone.utc)
        return dt, None
    except ValueError:
        return None, f"Invalid calendar timestamp '{text}'"


def compute_payload_hash(
    plant_id_str: str,
    source_event_id: str,
    asset_code: str,
    work_order_code: str,
    event_type: str,
    occurred_at: datetime,
    received_at: datetime,
) -> str:
    canonical = "|".join([
        plant_id_str,
        source_event_id,
        asset_code,
        work_order_code,
        event_type,
        occurred_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        received_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    ])
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_and_normalize_rows(
    plant_id_str: str,
    rows: List[Dict[str, Any]],
    column_mapping: Optional[Dict[str, str]] = None,
    expected_plant_code: Optional[str] = None,
    max_rows: int = 1000,
) -> List[ParsedRowResult]:
    if len(rows) > max_rows:
        raise ValueError(f"Import exceeds maximum allowed rows ({max_rows}); received {len(rows)} rows")
    if len(rows) == 0:
        raise ValueError("Import file contains zero data rows")

    mapping = column_mapping or {}
    results: List[ParsedRowResult] = []

    for idx, raw_row in enumerate(rows, start=1):
        errors: List[str] = []

        def get_field(canonical_key: str) -> Any:
            source_col = mapping.get(canonical_key, canonical_key)
            return raw_row.get(source_col)

        raw_event_id = get_field("event_id")
        raw_asset_id = get_field("asset_id")
        raw_wo_id = get_field("work_order_id")
        raw_type = get_field("type")
        raw_occurred = get_field("occurred_at")
        raw_received = get_field("received_at")
        raw_plant = get_field("plant_id")

        source_event_id = str(raw_event_id).strip() if raw_event_id is not None else ""
        asset_code = str(raw_asset_id).strip() if raw_asset_id is not None else ""
        work_order_code = str(raw_wo_id).strip() if raw_wo_id is not None else ""
        event_type = str(raw_type).strip().upper() if raw_type is not None else ""

        if not source_event_id:
            errors.append("event_id is required and cannot be empty")
        if not asset_code:
            errors.append("asset_id is required and cannot be empty")
        if not work_order_code:
            errors.append("work_order_id is required and cannot be empty")
        if event_type not in ("OPEN", "CLOSE"):
            errors.append(f"type must be 'OPEN' or 'CLOSE', got '{raw_type}'")

        if raw_plant is not None and str(raw_plant).strip() != "" and expected_plant_code:
            if str(raw_plant).strip().upper() != expected_plant_code.strip().upper():
                errors.append(
                    f"Row plant_id '{raw_plant}' does not match target plant '{expected_plant_code}'"
                )

        occurred_at, occ_err = parse_utc_whole_second(raw_occurred)
        if occ_err:
            errors.append(f"occurred_at: {occ_err}")

        received_at, rec_err = parse_utc_whole_second(raw_received)
        if rec_err:
            errors.append(f"received_at: {rec_err}")

        delay_seconds: Optional[int] = None
        if occurred_at and received_at:
            delay_seconds = int((received_at - occurred_at).total_seconds())
            if delay_seconds < 0:
                errors.append(
                    f"Negative arrival delay ({delay_seconds}s): received_at ({received_at.isoformat()}) must be at or after occurred_at ({occurred_at.isoformat()})"
                )

        payload_hash: Optional[str] = None
        if not errors and occurred_at and received_at:
            payload_hash = compute_payload_hash(
                plant_id_str=plant_id_str,
                source_event_id=source_event_id,
                asset_code=asset_code,
                work_order_code=work_order_code,
                event_type=event_type,
                occurred_at=occurred_at,
                received_at=received_at,
            )

        results.append(
            ParsedRowResult(
                row_number=idx,
                raw_payload=raw_row,
                source_event_id=source_event_id or None,
                asset_code=asset_code or None,
                work_order_code=work_order_code or None,
                event_type=event_type or None,
                occurred_at=occurred_at,
                received_at=received_at,
                payload_hash=payload_hash,
                validation_status="VALID" if not errors else "INVALID",
                validation_errors=errors,
                arrival_delay_seconds=delay_seconds,
            )
        )

    return results
