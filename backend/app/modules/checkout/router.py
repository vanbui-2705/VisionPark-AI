from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.database.idempotency import resolve_idempotency_key
from app.database.session import get_db
from app.modules.auth.dependencies import StationUser, require_roles
from app.modules.checkin.repository import DatabaseCheckInRepository
from app.modules.users.models import User
from app.modules.users.schemas import RoleName

from .schemas import (
    CheckOutPreviewResponse,
    CheckOutRequest,
    CheckOutResponse,
    PaymentRecordRequest,
)
from .service import CheckOutService

router = APIRouter(prefix="/parking", tags=["checkout"])


def get_checkout_service(db: Annotated[Session, Depends(get_db)]) -> CheckOutService:
    return CheckOutService(DatabaseCheckInRepository(db), session=db)


@router.post("/check-out/preview", response_model=CheckOutPreviewResponse)
def preview_check_out(
    request: CheckOutRequest,
    current_user: StationUser,
    service: CheckOutService = Depends(get_checkout_service),
) -> CheckOutPreviewResponse:
    """Xem trước phí và thông tin xe ra (chưa đóng phiên)."""
    return service.preview(request, operator=current_user)


@router.post("/check-out", response_model=CheckOutResponse)
def create_check_out(
    request: CheckOutRequest,
    current_user: StationUser,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    service: CheckOutService = Depends(get_checkout_service),
) -> CheckOutResponse:
    """Đóng phiên gửi xe idempotent, mở barrier, giảm bộ đếm (mục 4.7 nghiepvu.md)."""
    return service.process_checkout(
        request,
        operator=current_user,
        idempotency_key=idempotency_key,
    )


@router.post("/sessions/{session_id}/payments", response_model=CheckOutResponse)
def record_session_payment(
    session_id: UUID,
    request: PaymentRecordRequest,
    current_user: User = Depends(require_roles(RoleName.OPERATOR, RoleName.BUILDING_ADMIN)),
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
    service: CheckOutService = Depends(get_checkout_service),
) -> CheckOutResponse:
    """Ghi nhận thanh toán tiền mặt/override cho phiên PAYMENT_PENDING để hoàn tất xe ra."""
    norm_method = (request.payment_method or "CASH").strip().upper()
    if current_user.role.name != RoleName.OPERATOR and norm_method != "OVERRIDE":
        raise AppError(status_code=403, code="FORBIDDEN", message="Missing required permission")
    resolved_key = (
        resolve_idempotency_key(idempotency_key, request.idempotency_key)
        if idempotency_key is not None or request.idempotency_key is not None
        else None
    )
    return service.record_payment(
        session_id=session_id,
        operator=current_user,
        payment_method=request.payment_method,
        amount=request.amount,
        provider_ref=request.provider_ref,
        override_reason=request.override_reason,
        idempotency_key=resolved_key,
    )
