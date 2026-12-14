import secrets
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.security import hash_password
from app.database.session import get_db
from app.modules.audit_logs.models import AuditLog
from app.modules.auth.dependencies import CurrentUser, require_roles
from app.modules.buildings.models import Building, ParkingLot, UserBuilding
from app.modules.buildings.schemas import (
    BuildingAdminCreate,
    BuildingCreate,
    BuildingProvisionCreate,
    BuildingProvisionResponse,
    BuildingPublic,
    BuildingState,
)
from app.modules.lot_settings.schemas import default_settings
from app.modules.users.models import Role, User
from app.modules.users.schemas import RoleName, UserCreate
from app.modules.users.service import UserManagementService, to_public_user

router = APIRouter(prefix="/buildings", tags=["buildings"])
Db = Annotated[Session, Depends(get_db)]
SystemAdmin = Annotated[User, Depends(require_roles(RoleName.SYSTEM_ADMIN))]


@router.get("", response_model=list[BuildingPublic])
def list_buildings(db: Db, actor: CurrentUser):
    return db.scalars(select(Building).order_by(Building.code)).all()


@router.post("/provision", response_model=BuildingProvisionResponse, status_code=201)
def provision_building(
    payload: BuildingProvisionCreate, db: Db, actor: SystemAdmin, response: Response
):
    """Create a building, lot and first building administrator in one transaction."""
    if db.scalar(select(Building.id).where(Building.code == payload.building.code)):
        raise AppError(
            status_code=409, code="DUPLICATE_BUILDING", message="Building code already exists."
        )
    if db.scalar(select(User.id).where(User.username == payload.admin.username)) or (
        payload.admin.email and db.scalar(select(User.id).where(User.email == payload.admin.email))
    ):
        raise AppError(
            status_code=409, code="DUPLICATE_USER", message="Username or email already exists."
        )
    role = db.scalar(select(Role).where(Role.name == RoleName.BUILDING_ADMIN.value))
    if role is None:
        raise AppError(
            status_code=422, code="INVALID_ROLE", message="Building administrator role is missing."
        )

    temporary_password = secrets.token_urlsafe(18)
    building = Building(**payload.building.model_dump())
    try:
        db.add(building)
        db.flush()
        db.add(
            ParkingLot(
                building_id=building.id, settings=default_settings(building).model_dump(mode="json")
            )
        )
        admin = User(
            username=payload.admin.username,
            display_name=payload.admin.display_name,
            email=payload.admin.email,
            password_hash=hash_password(temporary_password),
            role=role,
            is_active=True,
            must_change_password=True,
        )
        db.add(admin)
        db.flush()
        db.add(UserBuilding(user_id=admin.id, building_id=building.id))
        public_building = BuildingPublic.model_validate(building)
        public_admin = to_public_user(admin, building_id=building.id)
        db.add_all(
            [
                AuditLog(
                    building_id=building.id,
                    user_id=actor.id,
                    action="CREATE_BUILDING",
                    entity_type="Building",
                    entity_id=str(building.id),
                    old_value=None,
                    new_value=public_building.model_dump(mode="json"),
                ),
                AuditLog(
                    building_id=building.id,
                    user_id=actor.id,
                    action="CREATE_USER",
                    entity_type="User",
                    entity_id=str(admin.id),
                    old_value=None,
                    new_value=public_admin.model_dump(mode="json"),
                ),
            ]
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            status_code=409,
            code="PROVISION_CONFLICT",
            message="Building or administrator already exists.",
        ) from exc
    response.headers["Cache-Control"] = "no-store"
    return BuildingProvisionResponse(
        building=public_building, admin=public_admin, temporary_password=temporary_password
    )


@router.post("", response_model=BuildingPublic, status_code=201)
def create_building(payload: BuildingCreate, db: Db, actor: SystemAdmin):
    row = Building(**payload.model_dump())
    db.add(row)
    try:
        db.flush()
        db.add(
            ParkingLot(building_id=row.id, settings=default_settings(row).model_dump(mode="json"))
        )
        db.add(
            AuditLog(
                building_id=row.id,
                user_id=actor.id,
                action="CREATE_BUILDING",
                entity_type="Building",
                entity_id=str(row.id),
                old_value=None,
                new_value=BuildingPublic.model_validate(row).model_dump(mode="json"),
            )
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            status_code=409, code="DUPLICATE_BUILDING", message="Building code already exists."
        ) from exc
    return row


@router.patch("/{building_id}", response_model=BuildingPublic)
def set_building_state(building_id: UUID, payload: BuildingState, db: Db, actor: SystemAdmin):
    row = db.get(Building, building_id)
    if row is None:
        raise AppError(status_code=404, code="NOT_FOUND", message="Building not found.")
    before = BuildingPublic.model_validate(row).model_dump(mode="json")
    row.is_active = payload.is_active
    db.add(
        AuditLog(
            building_id=row.id,
            user_id=actor.id,
            action="UPDATE_BUILDING",
            entity_type="Building",
            entity_id=str(row.id),
            old_value=before,
            new_value=BuildingPublic.model_validate(row).model_dump(mode="json"),
        )
    )
    db.commit()
    return row


@router.post("/{building_id}/admins", status_code=201)
def create_building_admin(
    building_id: UUID, payload: BuildingAdminCreate, db: Db, actor: SystemAdmin, response: Response
):
    row = db.get(Building, building_id)
    if row is None or not row.is_active:
        raise AppError(status_code=404, code="NOT_FOUND", message="Active building not found.")
    temporary_password = secrets.token_urlsafe(18)
    response.headers["Cache-Control"] = "no-store"
    user = UserManagementService(db).create(
        UserCreate(
            username=payload.username,
            display_name=payload.display_name,
            email=payload.email,
            password=temporary_password,
            role=RoleName.BUILDING_ADMIN,
            building_id=building_id,
        ),
        actor,
    )
    return {"user": user, "temporary_password": temporary_password}
