"""Provision existing DEMO_A/DEMO_B lanes for local Station check-in.

This command does not create users, lanes, vehicles or parking transactions.
It refuses databases with non-demo buildings or existing pricing/configuration.
"""

from __future__ import annotations

import sys
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.database.models  # noqa: E402,F401
from app.core.config import Settings  # noqa: E402
from app.database.session import DatabaseManager  # noqa: E402
from app.modules.buildings.models import Building, ParkingLot, UserBuilding  # noqa: E402
from app.modules.lot_settings.schemas import default_settings  # noqa: E402
from app.modules.lot_settings.service import configuration, readiness  # noqa: E402
from app.modules.pricing.models import CustomerClass, PricingRule, PricingVersion  # noqa: E402
from app.modules.pricing.service import has_effective_pricing  # noqa: E402
from app.modules.users.models import User  # noqa: E402
from scripts.seed_demo_environment import (  # noqa: E402
    VEHICLE_CAPACITIES,
    VEHICLE_PRICING_DEFAULTS,
    verify_safe_target_database,
)

DEMO_CODES = ("DEMO_A", "DEMO_B")


def main() -> None:
    settings = Settings()
    verify_safe_target_database(settings.database_url, environment=settings.environment)
    manager = DatabaseManager()
    manager.configure(settings.database_url)
    with manager.create_session() as db:
        buildings = list(db.scalars(select(Building).order_by(Building.code)))
        if {item.code for item in buildings} != {"DEFAULT", *DEMO_CODES}:
            raise RuntimeError("Refusing to provision a database outside the local demo layout")
        targets = [item for item in buildings if item.code in DEMO_CODES]
        for building in targets:
            lot = db.scalar(select(ParkingLot).where(ParkingLot.building_id == building.id))
            if lot is None or lot.settings:
                raise RuntimeError(f"{building.code}: parking settings already configured")
            if db.scalar(select(CustomerClass.id).where(CustomerClass.building_id == building.id)):
                raise RuntimeError(f"{building.code}: customer classes already configured")
            if db.scalar(
                select(PricingVersion.id).where(PricingVersion.building_id == building.id)
            ):
                raise RuntimeError(f"{building.code}: pricing already configured")
            if not db.scalar(
                select(User.id)
                .join(UserBuilding, UserBuilding.user_id == User.id)
                .where(
                    UserBuilding.building_id == building.id,
                    User.username == f"{building.code.lower()}_building_admin",
                )
            ):
                raise RuntimeError(f"{building.code}: demo administrator missing")

        for building in targets:
            lot = db.scalar(select(ParkingLot).where(ParkingLot.building_id == building.id))
            cfg = default_settings(building)
            for vehicle_type, (physical, safe) in VEHICLE_CAPACITIES.items():
                cfg.capacities[vehicle_type].physical_capacity = physical
                cfg.capacities[vehicle_type].safe_capacity = safe
            lot.settings = cfg.model_dump(mode="json")
            lot.settings_revision = int(lot.settings_revision or 0) + 1

            customer_class = CustomerClass(
                building_id=building.id,
                code="STANDARD",
                name="Khách tiêu chuẩn",
                discount_percent=0,
                active=True,
            )
            db.add(customer_class)
            admin_id = db.scalar(
                select(User.id)
                .join(UserBuilding, UserBuilding.user_id == User.id)
                .where(
                    UserBuilding.building_id == building.id,
                    User.username == f"{building.code.lower()}_building_admin",
                )
            )
            version = PricingVersion(
                building_id=building.id,
                version_number=1,
                active_from=datetime(2026, 1, 1, tzinfo=UTC),
                created_by_id=admin_id,
            )
            db.add(version)
            db.flush()
            for vehicle_type, values in VEHICLE_PRICING_DEFAULTS.items():
                for ticket_kind in ("HOURLY", "DAILY", "MONTHLY", "NIGHT"):
                    db.add(
                        PricingRule(
                            version_id=version.id,
                            vehicle_type=vehicle_type,
                            ticket_kind=ticket_kind,
                            customer_class_id=customer_class.id,
                            rule_data={
                                "customer_class": "STANDARD",
                                "discount_percent": 0,
                                **values,
                                "windows": [],
                            },
                        )
                    )
        db.flush()
        for building in targets:
            lot = db.scalar(select(ParkingLot).where(ParkingLot.building_id == building.id))
            result = readiness(db, building, configuration(building, lot), has_effective_pricing)
            if not result.ready:
                raise RuntimeError(f"{building.code}: not ready: {result.missing}")
        db.commit()
        print(
            "Provisioned DEMO_A and DEMO_B: standard class, 12 price rules each, "
            "capacity, ready for check-in"
        )


if __name__ == "__main__":
    main()
