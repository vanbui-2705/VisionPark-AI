"""Idempotent dev seed script for VisionPark Dashboard & M5 Operations Report.

Creates realistic sample data for a target building (default: DEMO_A / "Demo building A"):
1. 18 settled payments today (CASH + VIETQR_MOCK) across Morning (06:00-14:00)
   and Afternoon (14:00-22:00) shifts.
2. 7 days of daily_stats for CAR, MOTORBIKE, and BICYCLE (up to today).
3. Realistic PARKED occupancy (MOTORBIKE ~82.2% "Sắp đầy", CAR ~31.1%, BICYCLE ~20.0%)
   synced with parking_counters.
4. 5 monitored devices (3 ONLINE, 1 DEGRADED, 1 OFFLINE) with realistic heartbeat timestamps.

Usage (from repo root or backend/):
    python backend/scripts/seed_demo_m5.py
    python backend/scripts/seed_demo_m5.py --clean
    python backend/scripts/seed_demo_m5.py --building-code DEMO_A
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

PREFIX = "DEMO_M5_"
SEED_NOTE = "DEMO_M5_SEED"

# 18 settled payments distributed across Morning (06:00-14:00) and Afternoon (14:00-22:00)
# Format: (hour, minute, vehicle_type, method, amount_vnd, stay_minutes)
TODAY_PAYMENTS_SPEC: list[tuple[int, int, str, str, int, int]] = [
    # Morning shift (06:00 - 14:00): 9 tx -> CASH: 465,000 VND (6), VIETQR_MOCK: 270,000 VND (3)
    (7, 15, "CAR", "CASH", 85000, 95),
    (8, 30, "MOTORBIKE", "CASH", 25000, 65),
    (9, 45, "CAR", "VIETQR_MOCK", 110000, 140),
    (10, 20, "CAR", "CASH", 120000, 160),
    (11, 10, "MOTORBIKE", "CASH", 35000, 110),
    (12, 5, "CAR", "VIETQR_MOCK", 95000, 125),
    (12, 40, "CAR", "CASH", 140000, 190),
    (13, 15, "BICYCLE", "CASH", 60000, 180),
    (13, 45, "MOTORBIKE", "VIETQR_MOCK", 65000, 155),
    # Afternoon shift (14:00 - 22:00): 9 tx -> CASH: 410,000 VND (5), VIETQR_MOCK: 400,000 VND (4)
    (14, 30, "CAR", "CASH", 115000, 130),
    (15, 10, "MOTORBIKE", "VIETQR_MOCK", 45000, 95),
    (16, 0, "CAR", "VIETQR_MOCK", 150000, 210),
    (16, 45, "CAR", "CASH", 95000, 115),
    (17, 30, "MOTORBIKE", "CASH", 40000, 120),
    (18, 20, "CAR", "VIETQR_MOCK", 130000, 175),
    (19, 5, "CAR", "CASH", 125000, 165),
    (20, 15, "MOTORBIKE", "VIETQR_MOCK", 75000, 185),
    (21, 10, "BICYCLE", "CASH", 35000, 140),
]

# Historical 6 days before today: (days_ago, {vehicle_type: (entries, exits, revenue, peak)})
HISTORICAL_DAILY_SPEC: list[tuple[int, dict[str, tuple[int, int, int, int]]]] = [
    (
        6,
        {
            "CAR": (42, 40, 1680000, 29),
            "MOTORBIKE": (148, 144, 740000, 68),
            "BICYCLE": (18, 17, 145000, 9),
        },
    ),
    (
        5,
        {
            "CAR": (48, 46, 1920000, 34),
            "MOTORBIKE": (162, 158, 810000, 74),
            "BICYCLE": (21, 20, 165000, 11),
        },
    ),
    (
        4,
        {
            "CAR": (53, 51, 2140000, 37),
            "MOTORBIKE": (175, 170, 890000, 79),
            "BICYCLE": (24, 23, 190000, 12),
        },
    ),
    (
        3,
        {
            "CAR": (46, 45, 1850000, 31),
            "MOTORBIKE": (156, 152, 780000, 72),
            "BICYCLE": (19, 18, 150000, 10),
        },
    ),
    (
        2,
        {
            "CAR": (59, 56, 2410000, 41),
            "MOTORBIKE": (188, 182, 955000, 84),
            "BICYCLE": (26, 25, 205000, 13),
        },
    ),
    (
        1,
        {
            "CAR": (51, 49, 2080000, 36),
            "MOTORBIKE": (169, 165, 860000, 77),
            "BICYCLE": (22, 21, 175000, 11),
        },
    ),
]

# Target total PARKED vehicles per type (ratio against DEMO_A safe capacities 45 / 90 / 15)
DEFAULT_OCCUPANCY_TARGETS = {
    "CAR": 14,  # 14 / 45 = 31.1% (Còn chỗ - xanh)
    "MOTORBIKE": 74,  # 74 / 90 = 82.2% (Sắp đầy - vàng, >= 80% threshold)
    "BICYCLE": 3,  # 3 / 15  = 20.0% (Còn chỗ - xanh)
}


def resolve_database_url(cli_url: str | None) -> str:
    if cli_url:
        return cli_url
    env_url = os.environ.get("DATABASE_URL")
    if env_url:
        return env_url
    for env_path in (BACKEND_DIR / ".env", BACKEND_DIR.parent / ".env"):
        if env_path.is_file():
            for raw_line in env_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if line.startswith("DATABASE_URL="):
                    value = line.split("=", 1)[1].strip().strip('"').strip("'")
                    if value:
                        return value
    return "postgresql+psycopg://visionpark:visionpark@localhost:5433/visionpark"


def fingerprint(seed_key: str) -> str:
    return hashlib.sha256(seed_key.encode("utf-8")).hexdigest()


def building_zone(tz_name: str | None) -> ZoneInfo | type[UTC]:
    try:
        return ZoneInfo(tz_name or "Asia/Ho_Chi_Minh")
    except ZoneInfoNotFoundError:
        return UTC


def cleanup_demo_data(conn: Connection, building_id: UUID, today_local) -> dict[str, int]:
    """Delete ONLY records previously created by this script (DEMO_M5_ prefix)."""
    like_prefix = f"{PREFIX}%"
    tx_ids = list(
        conn.scalars(
            text(
                """
                SELECT id FROM parking_transactions
                WHERE building_id = :bid
                  AND (idempotency_key LIKE :pref OR notes = :note)
                """
            ),
            {"bid": building_id, "pref": like_prefix, "note": SEED_NOTE},
        )
    )

    deleted_payments = conn.execute(
        text(
            """
            DELETE FROM payments
            WHERE building_id = :bid
              AND (idempotency_key LIKE :pref OR provider_ref LIKE :pref)
            """
        ),
        {"bid": building_id, "pref": like_prefix},
    ).rowcount

    deleted_invoices = 0
    deleted_tx = 0
    if tx_ids:
        deleted_payments += conn.execute(
            text(
                """
                DELETE FROM payments
                WHERE building_id = :bid
                  AND invoice_id IN (
                      SELECT id FROM invoices
                      WHERE building_id = :bid AND transaction_id = ANY(:tx_ids)
                  )
                """
            ),
            {"bid": building_id, "tx_ids": tx_ids},
        ).rowcount
        deleted_invoices = conn.execute(
            text("DELETE FROM invoices WHERE building_id = :bid AND transaction_id = ANY(:tx_ids)"),
            {"bid": building_id, "tx_ids": tx_ids},
        ).rowcount
        deleted_tx = conn.execute(
            text("DELETE FROM parking_transactions WHERE building_id = :bid AND id = ANY(:tx_ids)"),
            {"bid": building_id, "tx_ids": tx_ids},
        ).rowcount

    deleted_devices = conn.execute(
        text("DELETE FROM devices WHERE building_id = :bid AND code LIKE :pref"),
        {"bid": building_id, "pref": like_prefix},
    ).rowcount

    deleted_stats = conn.execute(
        text(
            """
            DELETE FROM daily_stats
            WHERE building_id = :bid
              AND vehicle_type IN ('CAR', 'MOTORBIKE', 'BICYCLE')
              AND stat_date BETWEEN :start_day AND :end_day
            """
        ),
        {
            "bid": building_id,
            "start_day": today_local - timedelta(days=6),
            "end_day": today_local,
        },
    ).rowcount

    return {
        "payments": int(deleted_payments or 0),
        "invoices": int(deleted_invoices or 0),
        "transactions": int(deleted_tx or 0),
        "devices": int(deleted_devices or 0),
        "daily_stats": int(deleted_stats or 0),
    }


def sync_parking_counters(conn: Connection, building_id: UUID) -> dict[str, int]:
    """Synchronize parking_counters.occupied with real PARKED transactions per vehicle type."""
    now_utc = datetime.now(UTC)
    synced: dict[str, int] = {}
    for vehicle_type in ("CAR", "MOTORBIKE", "BICYCLE"):
        real_count = int(
            conn.scalar(
                text(
                    """
                    SELECT COUNT(1) FROM parking_transactions
                    WHERE building_id = :bid
                      AND status = 'PARKED'
                      AND vehicle_type = :vtype
                    """
                ),
                {"bid": building_id, "vtype": vehicle_type},
            )
            or 0
        )
        updated = conn.execute(
            text(
                """
                UPDATE parking_counters
                SET occupied = :occ, updated_at = :now
                WHERE building_id = :bid AND vehicle_type = :vtype
                """
            ),
            {"occ": real_count, "now": now_utc, "bid": building_id, "vtype": vehicle_type},
        ).rowcount
        if not updated:
            conn.execute(
                text(
                    """
                    INSERT INTO parking_counters (
                        id, building_id, vehicle_type, occupied, updated_at
                    )
                    VALUES (:id, :bid, :vtype, :occ, :now)
                    """
                ),
                {
                    "id": uuid4(),
                    "bid": building_id,
                    "vtype": vehicle_type,
                    "occ": real_count,
                    "now": now_utc,
                },
            )
        synced[vehicle_type] = real_count
    return synced


def seed_demo_m5(
    database_url: str,
    building_code: str = "DEMO_A",
    clean_only: bool = False,
) -> None:
    engine = create_engine(database_url)
    try:
        with engine.begin() as conn:
            building = (
                conn.execute(
                    text("SELECT id, code, name, timezone FROM buildings WHERE code = :code"),
                    {"code": building_code},
                )
                .mappings()
                .first()
            )
            if building is None:
                raise RuntimeError(
                    f"Building with code '{building_code}' not found. Run seed_demo first."
                )

            building_id: UUID = building["id"]
            zone = building_zone(building["timezone"])
            now_local = datetime.now(zone)
            today_local = now_local.date()
            now_utc = datetime.now(UTC)

            removed = cleanup_demo_data(conn, building_id, today_local)
            if clean_only:
                synced = sync_parking_counters(conn, building_id)
                print(f"[CLEAN] Building: {building['name']} ({building['code']})")
                print(f"  Removed DEMO_M5 records: {removed}")
                print(f"  Resynced parking_counters (real PARKED rows): {synced}")
                return

            in_lane = (
                conn.execute(
                    text(
                        """
                    SELECT id, name FROM lanes
                    WHERE building_id = :bid AND direction = 'IN' AND is_active = TRUE
                    ORDER BY name LIMIT 1
                    """
                    ),
                    {"bid": building_id},
                )
                .mappings()
                .first()
            )
            out_lane = (
                conn.execute(
                    text(
                        """
                    SELECT id, name FROM lanes
                    WHERE building_id = :bid AND direction = 'OUT' AND is_active = TRUE
                    ORDER BY name LIMIT 1
                    """
                    ),
                    {"bid": building_id},
                )
                .mappings()
                .first()
            )
            if in_lane is None or out_lane is None:
                raise RuntimeError(f"Active IN and OUT lanes are required for {building_code}.")

            pricing_version_id = conn.scalar(
                text(
                    """
                    SELECT id FROM pricing_versions
                    WHERE building_id = :bid
                    ORDER BY version_number DESC LIMIT 1
                    """
                ),
                {"bid": building_id},
            )
            if pricing_version_id is None:
                actor_id = conn.scalar(text("SELECT id FROM users ORDER BY created_at LIMIT 1"))
                if actor_id is None:
                    raise RuntimeError("No user found to own a seed pricing_version.")
                pricing_version_id = uuid4()
                conn.execute(
                    text(
                        """
                        INSERT INTO pricing_versions (
                            id, building_id, version_number, active_from,
                            created_by_id, created_at, updated_at
                        )
                        VALUES (:id, :bid, 1, :active_from, :actor_id, :now, :now)
                        """
                    ),
                    {
                        "id": pricing_version_id,
                        "bid": building_id,
                        "active_from": now_utc - timedelta(days=30),
                        "actor_id": actor_id,
                        "now": now_utc,
                    },
                )

            # 1. Seed 18 settled payments today (CASH + VIETQR_MOCK, Morning & Afternoon)
            today_stats_acc: dict[str, dict[str, int]] = {
                "CAR": {"entries": 0, "exits": 0, "revenue": 0},
                "MOTORBIKE": {"entries": 0, "exits": 0, "revenue": 0},
                "BICYCLE": {"entries": 0, "exits": 0, "revenue": 0},
            }
            morning_cash = 0
            afternoon_cash = 0
            total_today_revenue = 0

            for idx, (hour, minute, vtype, method, amount_vnd, stay_min) in enumerate(
                TODAY_PAYMENTS_SPEC, start=1
            ):
                exit_local = datetime(
                    today_local.year, today_local.month, today_local.day, hour, minute, tzinfo=zone
                )
                exit_utc = exit_local.astimezone(UTC)
                checkin_utc = exit_utc - timedelta(minutes=stay_min)

                tx_id = uuid4()
                inv_id = uuid4()
                pay_id = uuid4()
                idem_tx = f"{PREFIX}EXITED_{today_local.isoformat()}_{idx:02d}"
                idem_pay = f"{PREFIX}PAY_{today_local.isoformat()}_{idx:02d}"

                if vtype == "CAR":
                    plate = f"30H-{500 + idx:03d}.{10 + idx:02d}"
                    norm_plate = f"30H{500 + idx:03d}{10 + idx:02d}"
                    ticket_code = None
                    source = "AI_ACCEPTED"
                elif vtype == "MOTORBIKE":
                    plate = f"29B1-{600 + idx:03d}.{20 + idx:02d}"
                    norm_plate = f"29B1{600 + idx:03d}{20 + idx:02d}"
                    ticket_code = None
                    source = "AI_ACCEPTED"
                else:
                    plate = None
                    norm_plate = None
                    ticket_code = f"DEMO-M5-EXIT-BIKE-{idx:02d}"
                    source = "MANUAL_ENTRY"

                conn.execute(
                    text(
                        """
                        INSERT INTO parking_transactions (
                            id, building_id, license_plate, normalized_plate, ticket_code,
                            vehicle_type, status, lane_id, exit_lane_id,
                            check_in_time, exit_time, fee, source,
                            lane_snapshot_name, lane_snapshot_direction, lane_name_snapshot,
                            is_manual_override, notes, idempotency_key, request_fingerprint,
                            created_at, updated_at
                        )
                        VALUES (
                            :id, :bid, :plate, :norm_plate, :ticket_code,
                            :vtype, 'EXITED', :in_lane_id, :out_lane_id,
                            :checkin_time, :exit_time, :fee, :source,
                            :lane_name, 'IN', :lane_name,
                            :is_manual, :notes, :idem, :fp,
                            :checkin_time, :exit_time
                        )
                        """
                    ),
                    {
                        "id": tx_id,
                        "bid": building_id,
                        "plate": plate,
                        "norm_plate": norm_plate,
                        "ticket_code": ticket_code,
                        "vtype": vtype,
                        "in_lane_id": in_lane["id"],
                        "out_lane_id": out_lane["id"],
                        "checkin_time": checkin_utc,
                        "exit_time": exit_utc,
                        "fee": float(amount_vnd),
                        "source": source,
                        "lane_name": in_lane["name"],
                        "is_manual": vtype == "BICYCLE",
                        "notes": SEED_NOTE,
                        "idem": idem_tx,
                        "fp": fingerprint(idem_tx),
                    },
                )

                conn.execute(
                    text(
                        """
                        INSERT INTO invoices (
                            id, building_id, transaction_id, price_version_id,
                            status, check_out_time, lost_ticket, overtime, extra_free_minutes,
                            total_vnd, lines, created_at, updated_at
                        )
                        VALUES (
                            :id, :bid, :tx_id, :pv_id,
                            'PAID', :exit_time, FALSE, FALSE, 0,
                            :total_vnd, CAST(:lines AS JSON), :exit_time, :exit_time
                        )
                        """
                    ),
                    {
                        "id": inv_id,
                        "bid": building_id,
                        "tx_id": tx_id,
                        "pv_id": pricing_version_id,
                        "exit_time": exit_utc,
                        "total_vnd": amount_vnd,
                        "lines": (
                            f'[{{"label": "Phí gửi xe ({vtype})", "amount_vnd": {amount_vnd}}}]'
                        ),
                    },
                )

                conn.execute(
                    text(
                        """
                        INSERT INTO payments (
                            id, building_id, invoice_id, provider_ref, idempotency_key,
                            method, status, amount_vnd, confirmed_at,
                            provider_amount_vnd, provider_status, created_at, updated_at
                        )
                        VALUES (
                            :id, :bid, :inv_id, :prov_ref, :idem,
                            :method, 'PAID', :amount_vnd, :confirmed_at,
                            :amount_vnd, 'SUCCEEDED', :confirmed_at, :confirmed_at
                        )
                        """
                    ),
                    {
                        "id": pay_id,
                        "bid": building_id,
                        "inv_id": inv_id,
                        "prov_ref": f"{PREFIX}REF_{today_local.isoformat()}_{idx:02d}"
                        if method != "CASH"
                        else None,
                        "idem": idem_pay,
                        "method": method,
                        "amount_vnd": amount_vnd,
                        "confirmed_at": exit_utc,
                    },
                )

                today_stats_acc[vtype]["entries"] += 1
                today_stats_acc[vtype]["exits"] += 1
                today_stats_acc[vtype]["revenue"] += amount_vnd
                total_today_revenue += amount_vnd
                if method == "CASH":
                    if 6 <= hour < 14:
                        morning_cash += amount_vnd
                    elif 14 <= hour < 22:
                        afternoon_cash += amount_vnd

            # 2. Seed PARKED occupancy transactions so totals match target thresholds
            existing_parked = {
                row[0]: int(row[1])
                for row in conn.execute(
                    text(
                        """
                        SELECT vehicle_type, COUNT(1)
                        FROM parking_transactions
                        WHERE building_id = :bid AND status = 'PARKED'
                        GROUP BY vehicle_type
                        """
                    ),
                    {"bid": building_id},
                ).all()
            }

            parked_inserted: dict[str, int] = {}
            for vtype, target_total in DEFAULT_OCCUPANCY_TARGETS.items():
                current_real = existing_parked.get(vtype, 0)
                to_add = max(0, target_total - current_real)
                parked_inserted[vtype] = to_add
                for i in range(1, to_add + 1):
                    idem_key = f"{PREFIX}PARKED_{vtype}_{i:03d}"
                    checkin_utc = now_utc - timedelta(minutes=15 + (i * 7) % 300)
                    if vtype == "CAR":
                        plate = f"30K-{880 + i:03d}.{10 + (i % 89):02d}"
                        norm_plate = f"30K{880 + i:03d}{10 + (i % 89):02d}"
                        ticket_code = None
                        source = "AI_ACCEPTED"
                        is_manual = i == 1
                    elif vtype == "MOTORBIKE":
                        plate = f"29E2-{700 + i:03d}.{10 + (i % 89):02d}"
                        norm_plate = f"29E2{700 + i:03d}{10 + (i % 89):02d}"
                        ticket_code = None
                        source = "AI_ACCEPTED"
                        is_manual = i <= 3
                    else:
                        plate = None
                        norm_plate = None
                        ticket_code = f"DEMO-M5-BIKE-{i:03d}"
                        source = "MANUAL_ENTRY"
                        is_manual = True

                    conn.execute(
                        text(
                            """
                            INSERT INTO parking_transactions (
                                id, building_id, license_plate, normalized_plate, ticket_code,
                                vehicle_type, status, lane_id, check_in_time, fee, source,
                                lane_snapshot_name, lane_snapshot_direction, lane_name_snapshot,
                                is_manual_override, notes, idempotency_key, request_fingerprint,
                                created_at, updated_at
                            )
                            VALUES (
                                :id, :bid, :plate, :norm_plate, :ticket_code,
                                :vtype, 'PARKED', :lane_id, :checkin_time, 0, :source,
                                :lane_name, 'IN', :lane_name,
                                :is_manual, :notes, :idem, :fp,
                                :checkin_time, :checkin_time
                            )
                            """
                        ),
                        {
                            "id": uuid4(),
                            "bid": building_id,
                            "plate": plate,
                            "norm_plate": norm_plate,
                            "ticket_code": ticket_code,
                            "vtype": vtype,
                            "lane_id": in_lane["id"],
                            "checkin_time": checkin_utc,
                            "source": source,
                            "lane_name": in_lane["name"],
                            "is_manual": is_manual,
                            "notes": SEED_NOTE,
                            "idem": idem_key,
                            "fp": fingerprint(idem_key),
                        },
                    )
                    today_stats_acc[vtype]["entries"] += 1

            synced_counters = sync_parking_counters(conn, building_id)

            # 3. Seed 7 days of daily_stats (6 historical days + today)
            daily_rows: list[tuple] = []
            for days_ago, per_type in HISTORICAL_DAILY_SPEC:
                stat_date = today_local - timedelta(days=days_ago)
                for vtype, (entries, exits, revenue, peak) in per_type.items():
                    daily_rows.append((stat_date, vtype, entries, exits, revenue, peak))

            for vtype in ("CAR", "MOTORBIKE", "BICYCLE"):
                acc = today_stats_acc[vtype]
                peak = max(synced_counters[vtype], acc["exits"])
                daily_rows.append(
                    (today_local, vtype, acc["entries"], acc["exits"], acc["revenue"], peak)
                )

            for stat_date, vtype, entries, exits, revenue, peak in daily_rows:
                conn.execute(
                    text(
                        """
                        INSERT INTO daily_stats (
                            id, building_id, stat_date, vehicle_type,
                            entries, exits, revenue, occupancy_peak, created_at, updated_at
                        )
                        VALUES (
                            :id, :bid, :stat_date, :vtype,
                            :entries, :exits, :revenue, :peak, :now, :now
                        )
                        ON CONFLICT (building_id, stat_date, vehicle_type)
                        DO UPDATE SET
                            entries = EXCLUDED.entries,
                            exits = EXCLUDED.exits,
                            revenue = EXCLUDED.revenue,
                            occupancy_peak = EXCLUDED.occupancy_peak,
                            updated_at = EXCLUDED.updated_at
                        """
                    ),
                    {
                        "id": uuid4(),
                        "bid": building_id,
                        "stat_date": stat_date,
                        "vtype": vtype,
                        "entries": entries,
                        "exits": exits,
                        "revenue": Decimal(revenue),
                        "peak": peak,
                        "now": now_utc,
                    },
                )

            # 4. Seed 5 monitored devices (3 ONLINE, 1 DEGRADED, 1 OFFLINE)
            devices_spec = [
                (
                    "DEMO_M5_CAM_IN_01",
                    "Camera ALPR Cổng Vào 1",
                    "CAMERA",
                    "ONLINE",
                    now_utc - timedelta(seconds=15),
                ),
                (
                    "DEMO_M5_CAM_OUT_01",
                    "Camera ALPR Cổng Ra 1",
                    "CAMERA",
                    "ONLINE",
                    now_utc - timedelta(seconds=20),
                ),
                (
                    "DEMO_M5_BARRIER_IN_01",
                    "Barrier Cổng Vào 1",
                    "BARRIER",
                    "ONLINE",
                    now_utc - timedelta(seconds=25),
                ),
                (
                    "DEMO_M5_READER_01",
                    "Đầu đọc thẻ Vé Tháng 1",
                    "CARD_READER",
                    "DEGRADED",
                    now_utc - timedelta(seconds=35),
                ),
                (
                    "DEMO_M5_CAM_IN_02",
                    "Camera ALPR Cổng Vào 2",
                    "CAMERA",
                    "OFFLINE",
                    now_utc - timedelta(minutes=12),
                ),
            ]
            for code, name, dtype, status, heartbeat_at in devices_spec:
                conn.execute(
                    text(
                        """
                        INSERT INTO devices (
                            id, building_id, code, name, device_type,
                            status, last_heartbeat_at, metadata_json, created_at, updated_at
                        )
                        VALUES (
                            :id, :bid, :code, :name, :dtype,
                            :status, :hb, '{"seed": "DEMO_M5"}'::json, :now, :now
                        )
                        """
                    ),
                    {
                        "id": uuid4(),
                        "bid": building_id,
                        "code": code,
                        "name": name,
                        "dtype": dtype,
                        "status": status,
                        "hb": heartbeat_at,
                        "now": now_utc,
                    },
                )

            print(f"[SEEDED] Building: {building['name']} ({building['code']} / {building_id})")
            print(f"  Previous DEMO_M5 cleaned: {removed}")
            print(
                f"  Today PAID payments: {len(TODAY_PAYMENTS_SPEC)} tx | "
                f"Total: {total_today_revenue:,} VND | "
                f"Morning CASH: {morning_cash:,} VND | Afternoon CASH: {afternoon_cash:,} VND"
            )
            print(f"  Daily stats upserted: {len(daily_rows)} rows (7 days x 3 vehicle types)")
            print(
                f"  Parked demo rows added: {parked_inserted} | Synced counters: {synced_counters}"
            )
            print("  Devices seeded: 5 (3 ONLINE, 1 DEGRADED, 1 OFFLINE)")
    finally:
        engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Idempotent dev seed script for VisionPark Dashboard & M5 Operations Report."
    )
    parser.add_argument(
        "--building-code",
        default="DEMO_A",
        help="Target building code (default: DEMO_A).",
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional SQLAlchemy DATABASE_URL override (defaults to .env / localhost:5433).",
    )
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Remove all DEMO_M5_ demo records and resync parking_counters without re-seeding.",
    )
    args = parser.parse_args()
    db_url = resolve_database_url(args.database_url)
    seed_demo_m5(db_url, building_code=args.building_code, clean_only=args.clean)


if __name__ == "__main__":
    main()
