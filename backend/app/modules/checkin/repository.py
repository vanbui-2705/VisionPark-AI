from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.database.idempotency import (
    IdempotencyRecord,
    get_idempotency_record,
    upsert_idempotency_record,
)
from app.modules.alpr.models import Detection
from app.modules.lanes.models import Lane

from .models import ParkingTransaction, TransactionStatus


class CheckInRepository(ABC):
    @abstractmethod
    def get_lane(self, lane_id: UUID) -> Lane | None:
        raise NotImplementedError

    @abstractmethod
    def get_detection(self, detection_id: UUID) -> Detection | None:
        raise NotImplementedError

    @abstractmethod
    def get_by_idempotency_key(self, key: str) -> ParkingTransaction | None:
        raise NotImplementedError

    @abstractmethod
    def get_by_id(
        self, transaction_id: UUID, *, for_update: bool = False
    ) -> ParkingTransaction | None:
        raise NotImplementedError

    @abstractmethod
    def get_active_by_plate(
        self, normalized_plate: str, building_id: UUID | None = None
    ) -> ParkingTransaction | None:
        raise NotImplementedError

    def get_active_by_ticket_code(
        self, ticket_code: str, building_id: UUID | None = None
    ) -> ParkingTransaction | None:
        return None

    # ------------------------------------------------------------------
    # P3-M3-07 & BUILD-01: Checkout lookups & idempotency records
    # ------------------------------------------------------------------

    def get_checkout_eligible_by_plate(
        self,
        normalized_plate: str,
        building_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> list["ParkingTransaction"]:
        """Trả danh sách phiên đang mở (checkout-eligible) theo biển số."""
        return []

    def get_checkout_eligible_by_ticket(
        self,
        ticket_code: str,
        building_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> list["ParkingTransaction"]:
        """Trả danh sách phiên đang mở theo mã vé."""
        return []

    def get_by_idempotency_key_checkout(self, key: str) -> "ParkingTransaction | None":
        """Tìm phiên đã checkout bằng idempotency key (để idempotent)."""
        return None

    def get_operation_idempotency_record(
        self, operation: str, key: str, building_id: UUID | None = None
    ) -> IdempotencyRecord | None:
        """Tìm bản ghi IdempotencyRecord theo operation và key (BUILD-01)."""
        return None

    def save_operation_idempotency_record(
        self,
        *,
        building_id: UUID | None,
        operation: str,
        key: str,
        request_fingerprint: str,
        transaction_id: UUID | None,
        status: str,
        response_payload: dict | None = None,
    ) -> IdempotencyRecord | None:
        """Lưu/cập nhật bản ghi IdempotencyRecord (BUILD-01)."""
        return None

    @abstractmethod
    def save_transaction(self, values: dict) -> ParkingTransaction:
        raise NotImplementedError

    @abstractmethod
    def list_transactions(
        self,
        *,
        query: str | None = None,
        lane_id: UUID | None = None,
        status: str | None = None,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
        building_id: UUID | None = None,
        scoped: bool = False,
    ) -> tuple[list[ParkingTransaction], int]:
        raise NotImplementedError


class DatabaseCheckInRepository(CheckInRepository):
    def __init__(self, session: Session):
        self.session = session

    def summary(self, building_id: UUID | None = None, scoped: bool = False) -> dict[str, int]:
        stmt = select(
            func.count(ParkingTransaction.id),
            func.sum(case((ParkingTransaction.status == TransactionStatus.PARKED, 1), else_=0)),
            func.sum(case((ParkingTransaction.is_manual_override.is_(True), 1), else_=0)),
        )
        if scoped:
            stmt = stmt.where(ParkingTransaction.building_id == building_id)
        total, parked, manual = self.session.execute(stmt).one()
        return {"total": total, "parked": parked or 0, "manual": manual or 0}

    def get_lane(self, lane_id: UUID) -> Lane | None:
        return self.session.get(Lane, lane_id)

    def get_detection(self, detection_id: UUID) -> Detection | None:
        return self.session.get(Detection, detection_id)

    def get_by_idempotency_key(self, key: str) -> ParkingTransaction | None:
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(ParkingTransaction.idempotency_key == key)
        )
        return self.session.scalar(stmt)

    def get_by_id(
        self, transaction_id: UUID, *, for_update: bool = False
    ) -> ParkingTransaction | None:
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(ParkingTransaction.id == transaction_id)
        )
        if for_update:
            stmt = stmt.with_for_update(of=ParkingTransaction)
        return self.session.scalar(stmt)

    def get_active_by_plate(
        self, normalized_plate: str, building_id: UUID | None = None
    ) -> ParkingTransaction | None:
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(
                ParkingTransaction.normalized_plate == normalized_plate,
                ParkingTransaction.status == TransactionStatus.PARKED,
                ParkingTransaction.building_id == building_id,
            )
        )
        return self.session.scalar(stmt)

    def get_active_by_ticket_code(
        self, ticket_code: str, building_id: UUID | None = None
    ) -> ParkingTransaction | None:
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(
                ParkingTransaction.ticket_code == ticket_code,
                ParkingTransaction.status.in_(
                    [
                        TransactionStatus.PARKED,
                        TransactionStatus.ENTERED,
                        TransactionStatus.PAYMENT_PENDING,
                        TransactionStatus.PAID,
                    ]
                ),
            )
        )
        if building_id is not None:
            stmt = stmt.where(ParkingTransaction.building_id == building_id)
        return self.session.scalar(stmt)

    # ------------------------------------------------------------------
    # P3-M3-07: Checkout lookups
    # ------------------------------------------------------------------

    _CHECKOUT_ELIGIBLE = [
        TransactionStatus.PARKED,
        TransactionStatus.PAYMENT_PENDING,
        TransactionStatus.PAID,
    ]

    def get_checkout_eligible_by_plate(
        self,
        normalized_plate: str,
        building_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> list[ParkingTransaction]:
        """Phiên đang mở có thể checkout theo biển số chuẩn hóa trong phạm vi tòa."""
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(
                ParkingTransaction.normalized_plate == normalized_plate,
                ParkingTransaction.status.in_(self._CHECKOUT_ELIGIBLE),
            )
            .order_by(ParkingTransaction.check_in_time.asc())
        )
        if building_id is not None:
            stmt = stmt.where(ParkingTransaction.building_id == building_id)
        if for_update:
            stmt = stmt.with_for_update(of=ParkingTransaction)
        return list(self.session.scalars(stmt).all())

    def get_checkout_eligible_by_ticket(
        self,
        ticket_code: str,
        building_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> list[ParkingTransaction]:
        """Phiên đang mở có thể checkout theo mã vé trong phạm vi tòa."""
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(
                ParkingTransaction.ticket_code == ticket_code,
                ParkingTransaction.status.in_(self._CHECKOUT_ELIGIBLE),
            )
            .order_by(ParkingTransaction.check_in_time.asc())
        )
        if building_id is not None:
            stmt = stmt.where(ParkingTransaction.building_id == building_id)
        if for_update:
            stmt = stmt.with_for_update(of=ParkingTransaction)
        return list(self.session.scalars(stmt).all())

    def get_by_idempotency_key_checkout(self, key: str) -> ParkingTransaction | None:
        """Tìm phiên đã COMPLETED/EXITED bằng checkout idempotency key."""
        record = get_idempotency_record(self.session, operation="CHECKOUT", key=key)
        if record is not None and record.transaction_id is not None:
            tx = self.get_by_id(record.transaction_id)
            if tx is not None:
                return tx
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .where(
                or_(
                    ParkingTransaction.notes.like(f"%[CHECKOUT_KEY:{key}]%"),
                    ParkingTransaction.idempotency_key == key,
                ),
                ParkingTransaction.status.in_(
                    [TransactionStatus.COMPLETED, TransactionStatus.EXITED]
                ),
            )
        )
        return self.session.scalar(stmt)

    def get_operation_idempotency_record(
        self, operation: str, key: str, building_id: UUID | None = None
    ) -> IdempotencyRecord | None:
        return get_idempotency_record(
            self.session, operation=operation, key=key, building_id=building_id
        )

    def save_operation_idempotency_record(
        self,
        *,
        building_id: UUID | None,
        operation: str,
        key: str,
        request_fingerprint: str,
        transaction_id: UUID | None,
        status: str,
        response_payload: dict | None = None,
    ) -> IdempotencyRecord | None:
        return upsert_idempotency_record(
            self.session,
            building_id=building_id,
            operation=operation,
            key=key,
            request_fingerprint=request_fingerprint,
            transaction_id=transaction_id,
            status=status,
            response_payload=response_payload,
        )

    def save_transaction(self, values: dict) -> ParkingTransaction:
        transaction = ParkingTransaction(**values)
        self.session.add(transaction)
        self.session.flush()
        return transaction

    def list_transactions(
        self,
        *,
        query: str | None = None,
        lane_id: UUID | None = None,
        status: str | None = None,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
        building_id: UUID | None = None,
        scoped: bool = False,
    ) -> tuple[list[ParkingTransaction], int]:
        stmt = (
            select(ParkingTransaction)
            .options(
                joinedload(ParkingTransaction.lane),
                joinedload(ParkingTransaction.check_in_operator),
            )
            .order_by(ParkingTransaction.check_in_time.desc(), ParkingTransaction.id.desc())
        )
        if scoped:
            stmt = stmt.where(ParkingTransaction.building_id == building_id)
        if query:
            pattern = f"%{query.upper()}%"
            stmt = stmt.where(
                or_(
                    ParkingTransaction.license_plate.ilike(pattern),
                    ParkingTransaction.normalized_plate.ilike(pattern),
                    ParkingTransaction.ticket_code.ilike(pattern),
                )
            )
        if lane_id:
            stmt = stmt.where(ParkingTransaction.lane_id == lane_id)
        if status:
            stmt = stmt.where(ParkingTransaction.status == status)
        if from_time:
            stmt = stmt.where(ParkingTransaction.check_in_time >= from_time)
        if to_time:
            stmt = stmt.where(ParkingTransaction.check_in_time <= to_time)

        total = self.session.scalar(select(func.count()).select_from(stmt.subquery()))
        stmt = stmt.limit(limit).offset(offset)
        return list(self.session.scalars(stmt).all()), total


class FakeCheckInRepository(CheckInRepository):
    """Small in-memory repository retained for isolated service tests."""

    def __init__(self):
        self._fake_db: list[ParkingTransaction] = []

    def get_lane(self, lane_id: UUID) -> Lane | None:
        return Lane(
            id=lane_id,
            name="TEST_IN",
            direction="IN",
            video_source="fixture",
            is_active=True,
        )

    def get_detection(self, detection_id: UUID) -> Detection | None:
        return None

    def get_by_idempotency_key(self, key: str) -> ParkingTransaction | None:
        return next((item for item in self._fake_db if item.idempotency_key == key), None)

    def get_by_id(
        self, transaction_id: UUID, *, for_update: bool = False
    ) -> ParkingTransaction | None:
        del for_update
        return next((item for item in self._fake_db if item.id == transaction_id), None)

    def get_active_by_plate(
        self, normalized_plate: str, building_id: UUID | None = None
    ) -> ParkingTransaction | None:
        return next(
            (
                item
                for item in self._fake_db
                if item.normalized_plate == normalized_plate
                and item.status == TransactionStatus.PARKED
                and item.building_id == building_id
            ),
            None,
        )

    def get_checkout_eligible_by_plate(
        self,
        normalized_plate: str,
        building_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> list[ParkingTransaction]:
        del for_update
        return [
            item
            for item in self._fake_db
            if item.normalized_plate == normalized_plate
            and item.status
            in [
                TransactionStatus.PARKED,
                TransactionStatus.PAYMENT_PENDING,
                TransactionStatus.PAID,
            ]
            and item.building_id == building_id
        ]

    def get_checkout_eligible_by_ticket(
        self,
        ticket_code: str,
        building_id: UUID | None = None,
        *,
        for_update: bool = False,
    ) -> list[ParkingTransaction]:
        del for_update
        return [
            item
            for item in self._fake_db
            if item.ticket_code == ticket_code
            and item.status
            in [
                TransactionStatus.PARKED,
                TransactionStatus.PAYMENT_PENDING,
                TransactionStatus.PAID,
            ]
            and item.building_id == building_id
        ]

    def get_by_idempotency_key_checkout(self, key: str) -> ParkingTransaction | None:
        for item in self._fake_db:
            if item.status in [TransactionStatus.COMPLETED, TransactionStatus.EXITED]:
                if (
                    item.notes and f"[CHECKOUT_KEY:{key}]" in item.notes
                ) or item.idempotency_key == key:
                    return item
        return None

    def save_transaction(self, values: dict) -> ParkingTransaction:
        transaction = ParkingTransaction(id=uuid4(), **values)
        self._fake_db.append(transaction)
        return transaction

    def list_transactions(self, **kwargs) -> tuple[list[ParkingTransaction], int]:
        return list(self._fake_db), len(self._fake_db)
