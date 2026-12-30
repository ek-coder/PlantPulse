from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional
import base64
import hashlib
import hmac
import json

import bcrypt
import jwt

from app.core.config import get_settings

settings = get_settings()


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(data: Dict[str, Any], expires_minutes: Optional[int] = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(
        minutes=expires_minutes or settings.ACCESS_TOKEN_EXPIRE_MINUTES
    )
    to_encode.update({"exp": expire, "iat": datetime.now(timezone.utc)})
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> Dict[str, Any]:
    return jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])


def sign_cursor(payload: Dict[str, Any]) -> str:
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(
        settings.CURSOR_SIGNING_SECRET.encode("utf-8"),
        b64.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    return f"{b64}.{sig}"


def verify_cursor(cursor: str, expected_report_id: str, expected_list_type: str) -> Dict[str, Any]:
    if not cursor or "." not in cursor:
        raise ValueError("Invalid cursor format")
    b64, sig = cursor.split(".", 1)
    expected_sig = hmac.new(
        settings.CURSOR_SIGNING_SECRET.encode("utf-8"),
        b64.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        raise ValueError("Invalid cursor signature")
    padding = "=" * (-len(b64) % 4)
    try:
        raw = base64.urlsafe_b64decode(b64 + padding)
        data = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise ValueError("Malformed cursor payload") from exc
    if data.get("report_id") != str(expected_report_id) or data.get("list_type") != expected_list_type:
        raise ValueError("Cursor does not belong to this report or list")
    offset = data.get("offset")
    if not isinstance(offset, int) or offset < 0:
        raise ValueError("Invalid cursor offset")
    return data
