import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import relationship
from app.core.database import Base


def utcnow():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(120), nullable=False)
    email = Column(String(255), nullable=False, unique=True, index=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(32), nullable=False, default="viewer")  # admin, manager, analyst, viewer
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)

    plant_access = relationship("UserPlantAccess", back_populates="user", cascade="all, delete-orphan")


class Plant(Base):
    __tablename__ = "plants"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_code = Column(String(64), nullable=False, unique=True, index=True)
    name = Column(String(160), nullable=False)
    description = Column(Text, nullable=True)
    timezone = Column(String(64), nullable=False, default="UTC")
    location = Column(String(160), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)

    assets = relationship("Asset", back_populates="plant", cascade="all, delete-orphan")
    work_orders = relationship("WorkOrder", back_populates="plant", cascade="all, delete-orphan")
    user_access = relationship("UserPlantAccess", back_populates="plant", cascade="all, delete-orphan")


class UserPlantAccess(Base):
    __tablename__ = "user_plant_access"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    plant_role = Column(String(32), nullable=False, default="viewer")  # manager, analyst, viewer
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)

    user = relationship("User", back_populates="plant_access")
    plant = relationship("Plant", back_populates="user_access")

    __table_args__ = (
        UniqueConstraint("user_id", "plant_id", name="uq_user_plant_access"),
    )


class Asset(Base):
    __tablename__ = "assets"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    asset_code = Column(String(120), nullable=False)
    name = Column(String(200), nullable=False)
    category = Column(String(100), nullable=False, default="General Equipment")
    criticality = Column(String(32), nullable=False, default="MEDIUM")
    location_detail = Column(String(200), nullable=True)
    metadata_json = Column(JSONB, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)

    plant = relationship("Plant", back_populates="assets")
    work_orders = relationship("WorkOrder", back_populates="asset", cascade="all, delete-orphan")

    __table_args__ = (
        UniqueConstraint("plant_id", "asset_code", name="uq_assets_plant_code"),
        Index("ix_assets_plant_asset_code", "plant_id", "asset_code"),
    )


class WorkOrder(Base):
    __tablename__ = "work_orders"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    asset_id = Column(UUID(as_uuid=True), ForeignKey("assets.id", ondelete="CASCADE"), nullable=False, index=True)
    work_order_code = Column(String(120), nullable=False)
    status = Column(String(32), nullable=False, default="OPEN")  # OPEN, CLOSED, INCOMPLETE, CONFLICT
    opened_at = Column(DateTime(timezone=True), nullable=True)
    closed_at = Column(DateTime(timezone=True), nullable=True)
    duration_seconds = Column(Integer, nullable=True)
    lifecycle_quality = Column(String(64), nullable=False, default="VALID")  # VALID, UNMATCHED_CLOSE, UNMATCHED_OPEN, REPEATED_OPEN, REPEATED_CLOSE, CONFLICT
    event_count = Column(Integer, nullable=False, default=0)
    open_event_id = Column(String(120), nullable=True)
    close_event_id = Column(String(120), nullable=True)
    intervals_json = Column(JSONB, nullable=False, default=list)
    flags_json = Column(JSONB, nullable=False, default=list)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)

    plant = relationship("Plant", back_populates="work_orders")
    asset = relationship("Asset", back_populates="work_orders")

    __table_args__ = (
        UniqueConstraint("plant_id", "asset_id", "work_order_code", name="uq_work_orders_plant_asset_code"),
        Index("ix_work_orders_plant_status", "plant_id", "status"),
    )


class ImportBatch(Base):
    __tablename__ = "import_batches"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    filename = Column(String(255), nullable=False)
    file_format = Column(String(16), nullable=False)
    uploaded_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    uploaded_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    total_records = Column(Integer, nullable=False, default=0)
    valid_records = Column(Integer, nullable=False, default=0)
    accepted_records = Column(Integer, nullable=False, default=0)
    duplicate_records = Column(Integer, nullable=False, default=0)
    conflict_records = Column(Integer, nullable=False, default=0)
    rejected_records = Column(Integer, nullable=False, default=0)
    delayed_records = Column(Integer, nullable=False, default=0)
    out_of_order_records = Column(Integer, nullable=False, default=0)
    status = Column(String(32), nullable=False, default="completed")
    error_summary_json = Column(JSONB, nullable=False, default=list)


class RawEvent(Base):
    __tablename__ = "raw_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    import_batch_id = Column(UUID(as_uuid=True), ForeignKey("import_batches.id", ondelete="CASCADE"), nullable=False, index=True)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    row_number = Column(Integer, nullable=False)
    source_event_id = Column(String(120), nullable=True)
    asset_code = Column(String(120), nullable=True)
    work_order_code = Column(String(120), nullable=True)
    event_type = Column(String(32), nullable=True)
    occurred_at = Column(DateTime(timezone=True), nullable=True)
    received_at = Column(DateTime(timezone=True), nullable=True)
    payload_hash = Column(String(64), nullable=True, index=True)
    raw_payload = Column(JSONB, nullable=False, default=dict)
    validation_status = Column(String(32), nullable=False, default="VALID")  # VALID, INVALID
    validation_errors = Column(JSONB, nullable=False, default=list)
    processing_status = Column(String(32), nullable=False, default="ACCEPTED")  # ACCEPTED, EXACT_DUPLICATE, CONFLICT, REJECTED
    arrival_delay_seconds = Column(Integer, nullable=True)
    is_delayed = Column(Boolean, nullable=False, default=False)
    is_out_of_order = Column(Boolean, nullable=False, default=False)
    ingested_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)

    __table_args__ = (
        Index("ix_raw_events_plant_source_id", "plant_id", "source_event_id"),
        Index("ix_raw_events_plant_ingested", "plant_id", "ingested_at"),
    )


class EventVersion(Base):
    """
    Stores each distinct canonical payload version per (plant_id, source_event_id).
    Composite unique constraint (plant_id, source_event_id, payload_hash) guarantees
    atomic deduplication under concurrent uploads while preserving conflicting versions.
    """
    __tablename__ = "event_versions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    source_event_id = Column(String(120), nullable=False)
    payload_hash = Column(String(64), nullable=False)
    asset_code = Column(String(120), nullable=False)
    work_order_code = Column(String(120), nullable=False)
    event_type = Column(String(16), nullable=False)
    occurred_at = Column(DateTime(timezone=True), nullable=False)
    received_at = Column(DateTime(timezone=True), nullable=False)
    first_raw_event_id = Column(UUID(as_uuid=True), ForeignKey("raw_events.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)

    __table_args__ = (
        UniqueConstraint("plant_id", "source_event_id", "payload_hash", name="uq_event_versions_identity_hash"),
        Index("ix_event_versions_replay", "plant_id", "occurred_at", "received_at"),
    )


class CanonicalEvent(Base):
    __tablename__ = "canonical_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    source_event_id = Column(String(120), nullable=False)
    asset_id = Column(UUID(as_uuid=True), ForeignKey("assets.id", ondelete="CASCADE"), nullable=False, index=True)
    work_order_id = Column(UUID(as_uuid=True), ForeignKey("work_orders.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(16), nullable=False)
    occurred_at = Column(DateTime(timezone=True), nullable=False, index=True)
    received_at = Column(DateTime(timezone=True), nullable=False, index=True)
    arrival_delay_seconds = Column(Integer, nullable=False, default=0)
    is_delayed = Column(Boolean, nullable=False, default=False)
    is_out_of_order = Column(Boolean, nullable=False, default=False)
    payload_hash = Column(String(64), nullable=False)
    processing_status = Column(String(32), nullable=False, default="ACCEPTED")  # ACCEPTED, CONFLICT_QUARANTINED, ANOMALY_FLAGGED
    lifecycle_flag = Column(String(64), nullable=True)
    first_raw_event_id = Column(UUID(as_uuid=True), ForeignKey("raw_events.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)

    __table_args__ = (
        UniqueConstraint("plant_id", "source_event_id", name="uq_canonical_events_plant_source"),
        Index("ix_canonical_events_plant_occurred", "plant_id", "occurred_at"),
    )


class DataQualityIssue(Base):
    __tablename__ = "data_quality_issues"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    raw_event_id = Column(UUID(as_uuid=True), ForeignKey("raw_events.id", ondelete="SET NULL"), nullable=True)
    source_event_id = Column(String(120), nullable=True)
    asset_code = Column(String(120), nullable=True)
    work_order_code = Column(String(120), nullable=True)
    issue_type = Column(String(64), nullable=False, index=True)
    severity = Column(String(16), nullable=False, default="WARNING")  # INFO, WARNING, CRITICAL
    description = Column(Text, nullable=False)
    review_status = Column(String(24), nullable=False, default="OPEN")  # OPEN, REVIEWED, RESOLVED
    review_notes = Column(Text, nullable=True)
    reviewed_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    resolved_at = Column(DateTime(timezone=True), nullable=True)


class Alert(Base):
    __tablename__ = "alerts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=False, index=True)
    related_entity_type = Column(String(48), nullable=True)
    related_entity_id = Column(String(120), nullable=True)
    alert_type = Column(String(64), nullable=False, index=True)
    severity = Column(String(16), nullable=False, default="WARNING")  # INFO, WARNING, CRITICAL
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    is_read = Column(Boolean, nullable=False, default=False)
    acknowledged_at = Column(DateTime(timezone=True), nullable=True)
    acknowledged_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)


class WorkspaceSetting(Base):
    __tablename__ = "workspace_settings"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    workspace_name = Column(String(160), nullable=False, default="PlantPulse Operations")
    default_timezone = Column(String(64), nullable=False, default="UTC")
    date_format = Column(String(32), nullable=False, default="YYYY-MM-DD HH:mm:ss")
    default_plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="SET NULL"), nullable=True)
    theme_preference = Column(String(16), nullable=False, default="light")
    event_delay_threshold_seconds = Column(Integer, nullable=False, default=300)
    long_running_wo_hours = Column(Integer, nullable=False, default=24)
    duplicate_alert_threshold = Column(Integer, nullable=False, default=1)
    quality_score_threshold = Column(Integer, nullable=False, default=90)
    retention_days = Column(Integer, nullable=False, default=365)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow)


class Report(Base):
    __tablename__ = "reports"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plant_id = Column(UUID(as_uuid=True), ForeignKey("plants.id", ondelete="CASCADE"), nullable=True, index=True)
    report_type = Column(String(64), nullable=False, default="plant_operations")
    title = Column(String(200), nullable=False)
    created_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    window_from = Column(DateTime(timezone=True), nullable=False)
    as_of = Column(DateTime(timezone=True), nullable=False)
    known_at = Column(DateTime(timezone=True), nullable=False)
    filters_json = Column(JSONB, nullable=False, default=dict)
    summary_json = Column(JSONB, nullable=False, default=dict)
    status = Column(String(24), nullable=False, default="PUBLISHING")  # PUBLISHING, PUBLISHED
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)

    asset_rows = relationship("ReportAssetRow", back_populates="report", cascade="all, delete-orphan")
    issue_rows = relationship("ReportIssueRow", back_populates="report", cascade="all, delete-orphan")


class ReportAssetRow(Base):
    __tablename__ = "report_asset_rows"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    report_id = Column(UUID(as_uuid=True), ForeignKey("reports.id", ondelete="CASCADE"), nullable=False, index=True)
    rank = Column(Integer, nullable=False)
    asset_code = Column(String(120), nullable=False)
    downtime_seconds = Column(Integer, nullable=False)
    open_orders = Column(JSONB, nullable=False, default=list)
    work_order_count = Column(Integer, nullable=False, default=0)
    event_count = Column(Integer, nullable=False, default=0)

    report = relationship("Report", back_populates="asset_rows")

    __table_args__ = (
        UniqueConstraint("report_id", "rank", name="uq_report_asset_rows_rank"),
    )


class ReportIssueRow(Base):
    __tablename__ = "report_issue_rows"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    report_id = Column(UUID(as_uuid=True), ForeignKey("reports.id", ondelete="CASCADE"), nullable=False, index=True)
    seq = Column(Integer, nullable=False)
    event_id = Column(String(120), nullable=False)
    reason = Column(String(64), nullable=False)
    asset_code = Column(String(120), nullable=True)
    work_order_code = Column(String(120), nullable=True)
    details = Column(Text, nullable=True)

    report = relationship("Report", back_populates="issue_rows")

    __table_args__ = (
        UniqueConstraint("report_id", "seq", name="uq_report_issue_rows_seq"),
    )


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    action = Column(String(100), nullable=False)
    entity_type = Column(String(64), nullable=False)
    entity_id = Column(String(120), nullable=True)
    timestamp = Column(DateTime(timezone=True), nullable=False, default=utcnow, index=True)
    metadata_json = Column(JSONB, nullable=False, default=dict)
