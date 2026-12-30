from typing import List, Optional
import uuid

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import decode_access_token
from app.models.entities import AuditLog, Plant, User, UserPlantAccess

bearer_scheme = HTTPBearer(auto_error=False)

ROLE_HIERARCHY = {
    "viewer": 1,
    "analyst": 2,
    "manager": 3,
    "admin": 4,
}


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(credentials.credentials)
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
        user_uuid = uuid.UUID(user_id)
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.query(User).filter(User.id == user_uuid, User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found or inactive",
        )
    return user


def get_accessible_plant_ids(db: Session, user: User) -> Optional[List[uuid.UUID]]:
    """Returns None for global admin access, or explicit list of plant UUIDs for scoped users."""
    if user.role == "admin":
        return None
    rows = (
        db.query(UserPlantAccess.plant_id)
        .filter(UserPlantAccess.user_id == user.id)
        .all()
    )
    return [r[0] for r in rows]


def resolve_authorized_plant(
    db: Session,
    user: User,
    plant_identifier: str,
    min_role: str = "viewer",
) -> Plant:
    """
    Resolves a plant by UUID or plant_code, verifying both plant membership
    and required role. Returns 404 when the plant does not exist or is outside
    the caller's plant scope (preventing cross-plant ID enumeration), and 403
    when the user has plant membership but insufficient role.
    """
    plant = None
    try:
        plant_uuid = uuid.UUID(plant_identifier)
        plant = db.query(Plant).filter(Plant.id == plant_uuid).first()
    except ValueError:
        plant = db.query(Plant).filter(Plant.plant_code == plant_identifier).first()

    if not plant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plant not found")

    if user.role == "admin":
        return plant

    membership = (
        db.query(UserPlantAccess)
        .filter(UserPlantAccess.user_id == user.id, UserPlantAccess.plant_id == plant.id)
        .first()
    )
    if not membership:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plant not found")

    effective_rank = max(
        ROLE_HIERARCHY.get(user.role, 0),
        ROLE_HIERARCHY.get(membership.plant_role, 0),
    )
    # Plant-specific role takes precedence when lower or explicit; use membership role if assigned
    assigned_rank = ROLE_HIERARCHY.get(membership.plant_role, 0)
    required_rank = ROLE_HIERARCHY.get(min_role, 1)
    if assigned_rank < required_rank:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Requires {min_role} role for this plant",
        )
    return plant


def require_global_role(*allowed_roles: str):
    def _checker(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient permissions for this operation",
            )
        return user
    return _checker


def get_effective_plant_role(db: Session, user: User, plant_id: uuid.UUID) -> Optional[str]:
    if user.role == "admin":
        return "admin"
    membership = (
        db.query(UserPlantAccess)
        .filter(UserPlantAccess.user_id == user.id, UserPlantAccess.plant_id == plant_id)
        .first()
    )
    return membership.plant_role if membership else None


def record_audit_log(
    db: Session,
    user: Optional[User],
    action: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    metadata: Optional[dict] = None,
) -> None:
    entry = AuditLog(
        user_id=user.id if user else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id else None,
        metadata_json=metadata or {},
    )
    db.add(entry)
