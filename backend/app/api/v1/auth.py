from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, record_audit_log
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import create_access_token, hash_password, verify_password
from app.models.entities import Plant, User, UserPlantAccess
from app.schemas.common import (
    LoginRequest,
    LoginResponse,
    PasswordResetRequest,
    PlantAccessSummary,
    UserOut,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])
settings = get_settings()


def serialize_user(db: Session, user: User) -> UserOut:
    if user.role == "admin":
        plants = db.query(Plant).order_by(Plant.name.asc()).all()
        access = [
            PlantAccessSummary(
                plant_id=str(p.id),
                plant_code=p.plant_code,
                plant_name=p.name,
                plant_role="admin",
            )
            for p in plants
        ]
    else:
        rows = (
            db.query(UserPlantAccess, Plant)
            .join(Plant, Plant.id == UserPlantAccess.plant_id)
            .filter(UserPlantAccess.user_id == user.id)
            .order_by(Plant.name.asc())
            .all()
        )
        access = [
            PlantAccessSummary(
                plant_id=str(p.id),
                plant_code=p.plant_code,
                plant_name=p.name,
                plant_role=upa.plant_role,
            )
            for upa, p in rows
        ]
    return UserOut(
        id=str(user.id),
        name=user.name,
        email=user.email,
        role=user.role,
        is_active=user.is_active,
        plant_access=access,
    )


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is disabled",
        )

    token = create_access_token({"sub": str(user.id), "role": user.role, "email": user.email})
    record_audit_log(db, user, "LOGIN", "user", str(user.id), {"email": user.email})
    db.commit()
    return LoginResponse(
        access_token=token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(db, user),
    )


@router.post("/logout")
def logout(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    record_audit_log(db, current_user, "LOGOUT", "user", str(current_user.id))
    db.commit()
    return {"status": "logged_out"}


@router.post("/password-reset")
def reset_password(
    payload: PasswordResetRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect")
    current_user.password_hash = hash_password(payload.new_password)
    record_audit_log(db, current_user, "PASSWORD_UPDATED", "user", str(current_user.id))
    db.commit()
    return {"status": "password_updated"}


@router.get("/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return serialize_user(db, current_user)
