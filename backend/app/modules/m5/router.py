"""Non-fire M5 reporting and device monitoring APIs."""

import csv
import io
from datetime import UTC, date, datetime, timedelta
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.database.session import get_db
from app.modules.audit_logs.service import log_action
from app.modules.auth.dependencies import require_permissions, require_roles
from app.modules.buildings.models import Building, UserBuilding
from app.modules.checkin.models import ParkingTransaction
from app.modules.lanes.models import Lane
from app.modules.m5.models import DailyStat, Device
from app.modules.m5.service import aggregate_day
from app.modules.pricing.models import Invoice, Payment
from app.modules.users.models import User
from app.modules.users.schemas import RoleName

router = APIRouter(prefix="/m5", tags=["M5 reports and devices"])
Db = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_roles(RoleName.BUILDING_ADMIN))]
BuildingMember = Annotated[
    User,
    Depends(require_roles(RoleName.BUILDING_ADMIN, RoleName.OPERATOR, RoleName.ACCOUNTANT)),
]
RevenueReader = Annotated[User, Depends(require_permissions("view_revenue"))]

REVENUE_COLUMNS = ("stat_date", "vehicle_type", "entries", "exits", "revenue")


def allowed(db, actor, building_id):
    selected = db.info.get("building_id")
    if selected is not None and str(selected) != str(building_id):
        raise AppError(
            status_code=403, code="BUILDING_SCOPE", message="Building outside selected scope"
        )
    membership = db.scalar(
        select(UserBuilding.id).where(
            UserBuilding.user_id == actor.id, UserBuilding.building_id == building_id
        )
    )
    if membership is None:
        raise AppError(
            status_code=403, code="BUILDING_SCOPE", message="Building outside your scope"
        )


def row_dict(row):
    return {c.name: getattr(row, c.name) for c in row.__table__.columns}


@router.get("/dashboard")
def dashboard(building_id: UUID, db: Db, actor: BuildingMember):
    allowed(db, actor, building_id)
    lane_total = (
        db.scalar(select(func.count()).select_from(Lane).where(Lane.building_id == building_id))
        or 0
    )
    lane_active = (
        db.scalar(
            select(func.count())
            .select_from(Lane)
            .where(Lane.building_id == building_id, Lane.is_active.is_(True))
        )
        or 0
    )
    parked = (
        db.scalar(
            select(func.count())
            .select_from(ParkingTransaction)
            .where(
                ParkingTransaction.building_id == building_id, ParkingTransaction.status == "PARKED"
            )
        )
        or 0
    )
    return {
        "building_id": building_id,
        "lanes_total": lane_total,
        "lanes_active": lane_active,
        "parked": parked,
        "capacity": None,
        "available": None,
        "occupancy_status": "UNKNOWN",
    }


@router.get("/dashboard/overview")
def overview(db: Db, actor: BuildingMember):
    building_ids = list(
        db.scalars(select(UserBuilding.building_id).where(UserBuilding.user_id == actor.id))
    )
    return [dashboard(bid, db, actor) for bid in building_ids]


@router.get("/daily-stats")
def stats(
    building_id: UUID,
    db: Db,
    actor: RevenueReader,
    start: date | None = None,
    end: date | None = None,
):
    allowed(db, actor, building_id)
    if start and end and start > end:
        raise AppError(status_code=422, code="INVALID_RANGE", message="start must not exceed end")
    q = select(DailyStat).where(DailyStat.building_id == building_id)
    if start:
        q = q.where(DailyStat.stat_date >= start)
    if end:
        q = q.where(DailyStat.stat_date <= end)
    rows = db.scalars(q.order_by(DailyStat.stat_date.desc()).limit(1000))
    if actor.role.name == RoleName.ACCOUNTANT:
        return [{key: getattr(row, key) for key in REVENUE_COLUMNS} for row in rows]
    return [row_dict(row) for row in rows]


_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _safe_csv_cell(value: object) -> str:
    text = "" if value is None else str(value)
    if text.startswith(_CSV_FORMULA_PREFIXES) or text.lstrip(" ").startswith(_CSV_FORMULA_PREFIXES):
        return f"'{text}"
    return text


@router.get("/daily-stats.csv")
def stats_csv(
    building_id: UUID,
    db: Db,
    actor: RevenueReader,
    start: date | None = None,
    end: date | None = None,
):
    data = stats(building_id, db, actor, start, end)
    f = io.StringIO()
    w = csv.writer(f)
    keys = (
        REVENUE_COLUMNS
        if actor.role.name == RoleName.ACCOUNTANT
        else (*REVENUE_COLUMNS, "occupancy_peak")
    )
    w.writerow(keys)
    for r in data:
        w.writerow([_safe_csv_cell(r[k]) for k in keys])
    log_action(
        db=db,
        user_id=actor.id,
        action="EXPORT_M5_DAILY_STATS_CSV",
        entity_type="DailyStat",
        entity_id=str(building_id),
        new_value={
            "row_count": len(data),
            "start": start.isoformat() if start else None,
            "end": end.isoformat() if end else None,
        },
        building_id=building_id,
    )
    db.commit()
    return Response(
        content="\ufeff" + f.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": "attachment; filename=m5-report.csv"},
    )


@router.post("/daily-stats/rebuild")
def rebuild(building_id: UUID, day: date, db: Db, actor: Admin):
    allowed(db, actor, building_id)
    result = aggregate_day(db, building_id, day)
    db.commit()
    db.refresh(result)
    return row_dict(result)


class Heartbeat(BaseModel):
    building_id: UUID
    code: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=160)
    device_type: str = Field(min_length=1, max_length=40)
    degraded: bool = False


@router.post("/devices/heartbeat")
def heartbeat(payload: Heartbeat, db: Db, actor: Admin):
    allowed(db, actor, payload.building_id)
    device = db.scalar(
        select(Device).where(Device.building_id == payload.building_id, Device.code == payload.code)
    )
    if device is None:
        device = Device(
            building_id=payload.building_id,
            code=payload.code,
            name=payload.name,
            device_type=payload.device_type,
        )
        db.add(device)
    device.name = payload.name
    device.status = "DEGRADED" if payload.degraded else "ONLINE"
    device.last_heartbeat_at = datetime.now(UTC)
    db.commit()
    db.refresh(device)
    return row_dict(device)


@router.get("/devices")
def devices(
    building_id: UUID,
    db: Db,
    actor: Admin,
    offline_after_seconds: int = Query(90, ge=15, le=86400),
):
    allowed(db, actor, building_id)
    now = datetime.now(UTC)
    result = []
    for device in db.scalars(
        select(Device).where(Device.building_id == building_id).order_by(Device.code)
    ):
        data = row_dict(device)
        seen = device.last_heartbeat_at
        if (
            seen is None
            or (now - (seen if seen.tzinfo else seen.replace(tzinfo=UTC))).total_seconds()
            > offline_after_seconds
        ):
            data["status"] = "OFFLINE"
        result.append(data)
    return result


@router.get("/daily-stats.pdf")
def stats_pdf(
    building_id: UUID,
    db: Db,
    actor: RevenueReader,
    start: date | None = None,
    end: date | None = None,
):
    """Export the same building-scoped rows as CSV, as a printable PDF."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    rows = stats(building_id, db, actor, start, end)
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=landscape(A4), leftMargin=32, rightMargin=32)
    style = getSampleStyleSheet()
    finance_only = actor.role.name == RoleName.ACCOUNTANT
    title = "VisionPark - Revenue Report" if finance_only else "VisionPark - M5 Daily Report"
    content = [
        Paragraph(title, style["Title"]),
        Paragraph(
            f"Building: {building_id} | From: {start or 'all'} | To: {end or 'all'}",
            style["Normal"],
        ),
        Spacer(1, 16),
    ]
    keys = REVENUE_COLUMNS if finance_only else (*REVENUE_COLUMNS, "occupancy_peak")
    headings = ["Date", "Vehicle type", "Entries", "Exits", "Revenue (VND)"]
    widths = [100, 100, 80, 80, 120]
    if not finance_only:
        headings.append("Occupancy peak*")
        widths.append(120)
    data = [headings, *[[str(row[key]) for key in keys] for row in rows]]
    table = Table(data, repeatRows=1, hAlign="LEFT", colWidths=widths)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8eef7")),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.grey),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    content.append(table)
    if not finance_only:
        content.append(Spacer(1, 12))
        content.append(
            Paragraph(
                "* Occupancy peak is not yet calculated from historical events.", style["Normal"]
            )
        )
    doc.build(content)
    log_action(
        db=db,
        user_id=actor.id,
        action="EXPORT_M5_DAILY_STATS_PDF",
        entity_type="DailyStat",
        entity_id=str(building_id),
        new_value={
            "row_count": len(rows),
            "start": start.isoformat() if start else None,
            "end": end.isoformat() if end else None,
        },
        building_id=building_id,
    )
    db.commit()
    return Response(
        content=buffer.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": "attachment; filename=m5-report.pdf"},
    )


@router.get("/devices/alerts")
def device_alerts(
    building_id: UUID,
    db: Db,
    actor: Admin,
    offline_after_seconds: int = Query(90, ge=15, le=86400),
):
    """Current offline/degraded conditions, derived at request time (not push notifications)."""
    return [
        x
        for x in devices(building_id, db, actor, offline_after_seconds)
        if x["status"] in ("OFFLINE", "DEGRADED")
    ]


@router.get("/cash-shifts")
def cash_shift_report(
    building_id: UUID,
    start: datetime,
    end: datetime,
    db: Db,
    actor: RevenueReader,
):
    """Summarize real check-ins, check-outs and settled cash payments for a selected shift."""
    allowed(db, actor, building_id)
    if start.tzinfo is None or end.tzinfo is None or start >= end:
        raise AppError(
            status_code=422,
            code="INVALID_RANGE",
            message="Timezone-aware start and end are required, with start before end.",
        )
    entries = (
        db.scalar(
            select(func.count())
            .select_from(ParkingTransaction)
            .where(
                ParkingTransaction.building_id == building_id,
                ParkingTransaction.check_in_time >= start,
                ParkingTransaction.check_in_time < end,
            )
        )
        or 0
    )
    exits = (
        db.scalar(
            select(func.count())
            .select_from(Invoice)
            .where(
                Invoice.building_id == building_id,
                Invoice.check_out_time >= start,
                Invoice.check_out_time < end,
            )
        )
        or 0
    )
    cash = (
        db.scalar(
            select(func.coalesce(func.sum(Payment.amount_vnd), 0)).where(
                Payment.building_id == building_id,
                Payment.method == "CASH",
                Payment.status == "PAID",
                Payment.confirmed_at >= start,
                Payment.confirmed_at < end,
            )
        )
        or 0
    )
    return {
        "building_id": building_id,
        "start": start,
        "end": end,
        "entries": entries,
        "exits": exits,
        "cash_revenue_vnd": int(cash),
    }


def _building_today_window(timezone_name: str | None) -> tuple[date, datetime, datetime]:
    try:
        zone = ZoneInfo(timezone_name or "Asia/Ho_Chi_Minh")
    except ZoneInfoNotFoundError:
        zone = UTC
    local_day = datetime.now(zone).date()
    start = datetime.combine(local_day, datetime.min.time(), tzinfo=zone).astimezone(UTC)
    end = datetime.combine(
        local_day + timedelta(days=1), datetime.min.time(), tzinfo=zone
    ).astimezone(UTC)
    return local_day, start, end


@router.get("/revenue-today")
def revenue_today(
    db: Db,
    actor: RevenueReader,
    building_id: UUID | None = None,
):
    """Return real-time settled revenue (all payment methods, status='PAID') for today."""
    if building_id is not None:
        allowed(db, actor, building_id)
        building = db.get(Building, building_id)
        if building is None:
            raise AppError(status_code=404, code="NOT_FOUND", message="Building not found.")
        targets = [building]
        resolved_building_id: UUID | None = building.id
    elif actor.role.name == RoleName.SYSTEM_ADMIN.value:
        targets = list(db.scalars(select(Building).order_by(Building.name)))
        resolved_building_id = None
    else:
        scoped_id = db.info.get("building_id")
        if scoped_id is None:
            raise AppError(
                status_code=403, code="BUILDING_SCOPE", message="Building outside your scope"
            )
        allowed(db, actor, scoped_id)
        building = db.get(Building, scoped_id)
        if building is None:
            raise AppError(status_code=404, code="NOT_FOUND", message="Building not found.")
        targets = [building]
        resolved_building_id = building.id

    total_revenue = 0
    paid_count = 0
    report_day = datetime.now(UTC).date()
    for index, building in enumerate(targets):
        local_day, start, end = _building_today_window(building.timezone)
        if index == 0:
            report_day = local_day
        row = db.execute(
            select(
                func.coalesce(func.sum(Payment.amount_vnd), 0),
                func.count(Payment.id),
            ).where(
                Payment.building_id == building.id,
                Payment.status == "PAID",
                Payment.confirmed_at >= start,
                Payment.confirmed_at < end,
            )
        ).one()
        total_revenue += int(row[0] or 0)
        paid_count += int(row[1] or 0)

    return {
        "building_id": resolved_building_id,
        "date": report_day.isoformat(),
        "revenue_vnd": total_revenue,
        "paid_count": paid_count,
    }
