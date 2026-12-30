from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1)


class PasswordResetRequest(BaseModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=8, max_length=128)


class PlantAccessSummary(BaseModel):
    plant_id: str
    plant_code: str
    plant_name: str
    plant_role: str


class UserOut(BaseModel):
    id: str
    name: str
    email: str
    role: str
    is_active: bool
    plant_access: List[PlantAccessSummary] = []


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class PlantCreate(BaseModel):
    plant_code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=160)
    description: Optional[str] = None
    timezone: str = "UTC"
    location: Optional[str] = None


class PlantUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=160)
    description: Optional[str] = None
    timezone: Optional[str] = None
    location: Optional[str] = None


class AssetCreate(BaseModel):
    plant_id: str
    asset_code: str = Field(min_length=1, max_length=120)
    name: str = Field(min_length=1, max_length=200)
    category: str = "General Equipment"
    criticality: str = "MEDIUM"
    location_detail: Optional[str] = None
    metadata_json: Dict[str, Any] = {}


class AssetUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    category: Optional[str] = None
    criticality: Optional[str] = None
    location_detail: Optional[str] = None
    metadata_json: Optional[Dict[str, Any]] = None


class IssueReviewUpdate(BaseModel):
    review_status: str = Field(pattern="^(OPEN|REVIEWED|RESOLVED)$")
    review_notes: Optional[str] = None


class WorkspaceSettingsUpdate(BaseModel):
    workspace_name: Optional[str] = Field(default=None, min_length=1, max_length=160)
    default_timezone: Optional[str] = None
    date_format: Optional[str] = None
    default_plant_id: Optional[str] = None
    theme_preference: Optional[str] = Field(default=None, pattern="^(light|dark|system)$")
    event_delay_threshold_seconds: Optional[int] = Field(default=None, ge=0, le=86400)
    long_running_wo_hours: Optional[int] = Field(default=None, ge=1, le=720)
    duplicate_alert_threshold: Optional[int] = Field(default=None, ge=1, le=1000)
    quality_score_threshold: Optional[int] = Field(default=None, ge=1, le=100)
    retention_days: Optional[int] = Field(default=None, ge=7, le=3650)


class UserCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(pattern="^(admin|manager|analyst|viewer)$")
    plant_assignments: List[Dict[str, str]] = []  # [{"plant_id": ..., "plant_role": ...}]


class UserUpdate(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = Field(default=None, pattern="^(admin|manager|analyst|viewer)$")
    is_active: Optional[bool] = None
    plant_assignments: Optional[List[Dict[str, str]]] = None


class ReportGenerateRequest(BaseModel):
    plant_id: str
    report_type: str = "plant_operations"
    title: Optional[str] = None
    window_from: Optional[datetime] = None
    as_of: Optional[datetime] = None
    known_at: Optional[datetime] = None
    # Alias fields for strict snapshot API compatibility
    from_ts: Optional[datetime] = Field(default=None, alias="from")

    model_config = {"populate_by_name": True}
