"""Scope active ticket_code uniqueness to each building.

Revision ID: 20261214_0024
Revises: 20261113_0023
Create Date: 2026-12-14
"""

import sqlalchemy as sa
from alembic import op

revision = "20261214_0024"
down_revision = "20261113_0023"
branch_labels = None
depends_on = None

_ACTIVE_TICKET_FILTER = (
    "status IN ('PARKED', 'ENTERED', 'PAYMENT_PENDING', 'PAID') AND ticket_code IS NOT NULL"
)


def upgrade() -> None:
    op.drop_index(
        "uq_parking_transactions_active_ticket",
        table_name="parking_transactions",
        if_exists=True,
    )
    op.create_index(
        "uq_parking_transactions_active_ticket",
        "parking_transactions",
        ["building_id", "ticket_code"],
        unique=True,
        sqlite_where=sa.text(_ACTIVE_TICKET_FILTER),
        postgresql_where=sa.text(_ACTIVE_TICKET_FILTER),
    )


def downgrade() -> None:
    connection = op.get_bind()
    duplicate = connection.execute(
        sa.text(
            "SELECT ticket_code FROM parking_transactions "
            f"WHERE {_ACTIVE_TICKET_FILTER} "
            "GROUP BY ticket_code HAVING COUNT(*) > 1 LIMIT 1"
        )
    ).scalar()
    if duplicate is not None:
        raise RuntimeError(
            "Cannot downgrade uq_parking_transactions_active_ticket while duplicate "
            "active ticket codes exist across buildings."
        )
    op.drop_index(
        "uq_parking_transactions_active_ticket",
        table_name="parking_transactions",
        if_exists=True,
    )
    op.create_index(
        "uq_parking_transactions_active_ticket",
        "parking_transactions",
        ["ticket_code"],
        unique=True,
        sqlite_where=sa.text(_ACTIVE_TICKET_FILTER),
        postgresql_where=sa.text(_ACTIVE_TICKET_FILTER),
    )
