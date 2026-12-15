from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.middleware import correlation_id_context

from .models import AuditLog

SENSITIVE_KEY_PARTS = ("password", "secret", "token", "jwt", "hash")
SAFE_METADATA_KEYS = frozenset({"token_version", "must_change_password"})
_FINANCIAL_FIELDS = frozenset(
    {
        "amount",
        "amount_vnd",
        "exit_time",
        "fee",
        "invoice_id",
        "method",
        "payment_id",
        "payment_method",
        "provider_amount_vnd",
        "provider_ref",
        "provider_status",
        "status",
        "total",
        "total_vnd",
        "transaction_id",
    }
)


def financial_fields(value: object) -> dict[str, object] | None:
    if not isinstance(value, dict):
        return None
    return {
        key: item
        for key, item in value.items()
        if key in _FINANCIAL_FIELDS and (item is None or isinstance(item, str | int | float))
    } or None


def _redact(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: (
                "[REDACTED]"
                if str(key).lower() not in SAFE_METADATA_KEYS
                and any(part in str(key).lower() for part in SENSITIVE_KEY_PARTS)
                else _redact(item)
            )
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_redact(item) for item in value]
    return value


def log_action(
    db: Session,
    user_id: UUID | None,
    action: str,
    entity_type: str,
    entity_id: str,
    old_value: Any | None = None,
    new_value: Any | None = None,
    building_id: UUID | None = None,
):
    """Hàm tiện ích để lưu vết hệ thống."""
    scoped_building = building_id
    if scoped_building is None:
        session_scope = db.info.get("building_id")
        if isinstance(session_scope, UUID):
            scoped_building = session_scope
    kwargs: dict[str, Any] = {
        "user_id": user_id,
        "action": action,
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "correlation_id": correlation_id_context.get(),
        "old_value": _redact(old_value),
        "new_value": _redact(new_value),
    }
    if scoped_building is not None:
        kwargs["building_id"] = scoped_building
    audit_entry = AuditLog(**kwargs)
    db.add(audit_entry)
    return audit_entry
