from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.core.security import hash_password
from app.modules.audit_logs.models import AuditLog
from app.modules.buildings.models import DEFAULT_BUILDING_ID, Building, UserBuilding
from app.modules.lanes.models import Lane, LaneDirection
from app.modules.m5.models import DailyStat
from app.modules.operations.models import ErrorEvent
from app.modules.users.models import Role, User
from app.modules.users.schemas import RoleName
from tests.conftest import login


def role_headers(client, db_session, role_name: RoleName) -> dict[str, str]:
    role = db_session.scalar(select(Role).where(Role.name == role_name.value))
    username = f"role-test-{role_name.value.lower()}"
    user = User(
        username=username,
        display_name=username,
        password_hash=hash_password("role-test-password"),
        role=role,
        is_active=True,
    )
    db_session.add(user)
    db_session.flush()
    db_session.add(UserBuilding(user_id=user.id, building_id=DEFAULT_BUILDING_ID))
    db_session.commit()
    token = login(client, username, "role-test-password")["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_accountant_can_read_parking_and_audit_but_cannot_operate(
    client, db_session, operator_headers
):
    lane = db_session.scalar(select(Lane).where(Lane.direction == LaneDirection.IN))
    created = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(lane.id), "license_plate": "29A12345"},
        headers={**operator_headers, "Idempotency-Key": "accountant-read-seed"},
    )
    assert created.status_code == 201, created.text
    transaction_id = created.json()["transaction"]["id"]
    db_session.add(
        AuditLog(
            building_id=DEFAULT_BUILDING_ID,
            action="PAYMENT_RECEIVED",
            entity_type="ParkingTransaction",
            entity_id=transaction_id,
            new_value={"amount": 5000, "payment_method": "CASH", "source": "CHECK_OUT_DIRECT"},
        )
    )
    db_session.commit()
    headers = role_headers(client, db_session, RoleName.ACCOUNTANT)

    history = client.get("/api/v1/parking/transactions?paginated=true", headers=headers)
    assert history.status_code == 200
    assert history.json()["total"] == 1
    detail = client.get(f"/api/v1/parking/transactions/{transaction_id}", headers=headers)
    assert detail.status_code == 200
    unpaginated = client.get("/api/v1/parking/transactions", headers=headers)
    assert unpaginated.status_code == 200
    for transaction in (
        detail.json(),
        history.json()["items"][0],
        history.json()["data"][0],
        unpaginated.json()[0],
    ):
        assert transaction["license_plate"] == "29A12345"
        assert transaction["id"] == transaction_id
        assert {"fee", "exit_time"} <= transaction.keys()
        assert {"lane_id", "source", "detection_id", "image_url", "notes"}.isdisjoint(transaction)
    assert (
        client.get(
            "/api/v1/parking/transactions", params={"lane_id": str(lane.id)}, headers=headers
        ).status_code
        == 403
    )
    summary = client.get("/api/v1/parking/summary", headers=headers)
    assert summary.status_code == 200
    assert summary.json() == {"total": 1, "parked": 1, "manual": 1}
    audits = client.get("/api/v1/audit-logs/?paginated=true", headers=headers)
    assert audits.status_code == 200
    assert audits.json()["total"] == 1
    financial_audit = audits.json()["items"][0]
    assert financial_audit["action"] == "PAYMENT_RECEIVED"
    assert financial_audit["actor"] is None and financial_audit["source"] is None
    assert financial_audit["after"] == {"amount": 5000, "payment_method": "CASH"}

    forbidden_checkin = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(lane.id), "license_plate": "30A12345"},
        headers=headers,
    )
    assert forbidden_checkin.status_code == 403
    assert forbidden_checkin.json()["code"] == "FORBIDDEN"
    assert client.get("/api/v1/alpr/detections", headers=headers).status_code == 403
    assert client.get("/api/v1/alpr/media/sample.jpg", headers=headers).status_code == 403
    assert client.get("/api/v1/users", headers=headers).status_code == 403
    assert client.get("/api/v1/parking/summary").status_code == 401


def test_building_admin_can_supervise_but_cannot_operate_station(
    client, db_session, operator_headers
):
    lane = db_session.scalar(select(Lane).where(Lane.direction == LaneDirection.IN))
    exit_lane = db_session.scalar(select(Lane).where(Lane.direction == LaneDirection.OUT))
    headers = role_headers(client, db_session, RoleName.BUILDING_ADMIN)

    assert client.get("/api/v1/lanes/active", headers=headers).status_code == 200
    assert client.get("/api/v1/alpr/detections?paginated=true", headers=headers).status_code == 200
    missing_id = uuid4()
    assert client.get(f"/api/v1/alpr/detections/{missing_id}", headers=headers).status_code == 404
    assert (
        client.post(
            f"/api/v1/alpr/detections/{missing_id}/confirm",
            json={"confirmed_plate": "29A12345"},
            headers=headers,
        ).status_code
        == 403
    )
    invalid_image = client.post(
        "/api/v1/alpr/detections",
        data={"lane_id": str(lane.id)},
        files={"image": ("invalid.png", b"not-an-image", "image/png")},
        headers=headers,
    )
    assert invalid_image.status_code == 403
    fire = client.post(
        "/api/v1/alpr/fire-detection",
        data={"camera_id": str(lane.id)},
        files={"image": ("frame.png", b"frame", "image/png")},
        headers=headers,
    )
    assert fire.status_code == 403

    checkin = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(lane.id), "license_plate": "30A12345"},
        headers={**operator_headers, "Idempotency-Key": "supervised-checkin"},
    )
    assert checkin.status_code == 201, checkin.text
    session_id = checkin.json()["transaction"]["id"]
    entrance = {"lane_id": str(lane.id), "license_plate": "30A12345"}
    checkout = {"session_id": session_id, "exit_lane_id": str(exit_lane.id)}
    for path, payload in (
        ("/api/v1/parking/check-in", entrance),
        ("/api/v1/parking/access-check", entrance),
        ("/api/v1/parking/check-out/preview", checkout),
        ("/api/v1/parking/check-out", checkout),
        (f"/api/v1/parking/sessions/{session_id}/payments", {"amount": 5000}),
    ):
        response = client.post(path, json=payload, headers=headers)
        assert response.status_code == 403, (path, response.text)
        assert response.json()["code"] == "FORBIDDEN"
    assert (
        client.post(
            f"/api/v1/parking/sessions/{session_id}/images/entry",
            files={"image": ("frame.png", b"frame", "image/png")},
            headers=headers,
        ).status_code
        == 403
    )
    for path in ("/api/v1/parking/transactions", "/api/v1/parking/summary", "/api/v1/audit-logs/"):
        response = client.get(path, headers=headers)
        assert response.status_code == 200, path
    assert client.get("/api/v1/users", headers=headers).status_code == 200


@pytest.mark.parametrize("role", list(RoleName))
def test_m5_revenue_requires_business_permission_and_building_scope(client, db_session, role):
    headers = role_headers(client, db_session, role)
    building = {"building_id": str(DEFAULT_BUILDING_ID)}
    reports = (
        ("daily-stats", {}),
        ("daily-stats.csv", {}),
        ("daily-stats.pdf", {}),
        (
            "cash-shifts",
            {"start": "2026-12-01T00:00:00+07:00", "end": "2026-12-01T08:00:00+07:00"},
        ),
    )
    assert client.get("/api/v1/m5/dashboard", params=building, headers=headers).status_code == 200
    for report, params in reports:
        response = client.get(
            f"/api/v1/m5/{report}", params={**building, **params}, headers=headers
        )
        if role == RoleName.OPERATOR:
            assert response.status_code == 403, report
            assert response.json()["code"] == "FORBIDDEN"
        else:
            assert response.status_code == 200, (report, response.text)

    if role in {RoleName.BUILDING_ADMIN, RoleName.ACCOUNTANT}:
        response = client.get(
            "/api/v1/m5/daily-stats", params={"building_id": str(uuid4())}, headers=headers
        )
        assert response.status_code == 403
        assert response.json()["code"] == "BUILDING_SCOPE"


def test_system_admin_cannot_operate_station_or_read_operational_histories(
    client, db_session, operator_headers, admin_token
):
    lane = db_session.scalar(select(Lane).where(Lane.direction == LaneDirection.IN))
    exit_lane = db_session.scalar(select(Lane).where(Lane.direction == LaneDirection.OUT))
    headers = {"Authorization": f"Bearer {admin_token}"}

    # Governance & diagnostics stay available to SYSTEM_ADMIN
    assert client.get("/api/v1/lanes/active", headers=headers).status_code == 200
    assert client.get("/api/v1/users", headers=headers).status_code == 200
    assert client.get("/api/v1/audit-logs/", headers=headers).status_code == 200

    # Detection history & media are operational, forbidden for SYSTEM_ADMIN
    assert client.get("/api/v1/alpr/detections?paginated=true", headers=headers).status_code == 403
    missing_id = uuid4()
    assert client.get(f"/api/v1/alpr/detections/{missing_id}", headers=headers).status_code == 403
    assert client.get("/api/v1/alpr/media/record.jpg", headers=headers).status_code == 403
    assert (
        client.post(
            f"/api/v1/alpr/detections/{missing_id}/confirm",
            json={"confirmed_plate": "29A12345"},
            headers=headers,
        ).status_code
        == 403
    )
    # Persisting a detection via station capture is forbidden for SYSTEM_ADMIN
    assert (
        client.post(
            "/api/v1/alpr/detections",
            data={"lane_id": str(lane.id), "mode": "final"},
            files={"image": ("frame.png", b"not-an-image", "image/png")},
            headers=headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/alpr/fire-detection",
            data={"camera_id": str(lane.id)},
            files={"image": ("frame.png", b"frame", "image/png")},
            headers=headers,
        ).status_code
        == 403
    )

    # Seed a parking session via operator; SYSTEM_ADMIN cannot operate or read history.
    checkin = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(lane.id), "license_plate": "30A99999"},
        headers={**operator_headers, "Idempotency-Key": "sysadmin-forbid-seed"},
    )
    assert checkin.status_code == 201, checkin.text
    session_id = checkin.json()["transaction"]["id"]

    entrance = {"lane_id": str(lane.id), "license_plate": "30A99999"}
    checkout = {"session_id": session_id, "exit_lane_id": str(exit_lane.id)}
    for path, payload in (
        ("/api/v1/parking/check-in", entrance),
        ("/api/v1/parking/access-check", entrance),
        ("/api/v1/parking/check-out/preview", checkout),
        ("/api/v1/parking/check-out", checkout),
        (f"/api/v1/parking/sessions/{session_id}/payments", {"amount": 5000}),
    ):
        response = client.post(path, json=payload, headers=headers)
        assert response.status_code == 403, (path, response.text)
        assert response.json()["code"] == "FORBIDDEN"

    assert (
        client.post(
            f"/api/v1/parking/sessions/{session_id}/images/entry",
            files={"image": ("frame.png", b"frame", "image/png")},
            headers=headers,
        ).status_code
        == 403
    )
    for path in (
        "/api/v1/parking/transactions",
        f"/api/v1/parking/transactions/{session_id}",
        "/api/v1/parking/summary",
        f"/api/v1/parking/sessions/{session_id}/images/entry/{'a' * 32}.jpg",
    ):
        response = client.get(path, headers=headers)
        assert response.status_code == 403, path


def test_building_admin_error_center_filters_events_by_building(client, db_session):
    outside = Building(code="OTHER-ERRORS", name="Other building")
    db_session.add(outside)
    db_session.flush()
    for building_id, code in ((DEFAULT_BUILDING_ID, "LOCAL_ERROR"), (outside.id, "OTHER_ERROR")):
        db_session.add(
            ErrorEvent(building_id=building_id, code=code, status=503, source="API", message=code)
        )
    db_session.commit()
    headers = role_headers(client, db_session, RoleName.BUILDING_ADMIN)

    response = client.get("/api/v1/errors", headers=headers)
    assert response.status_code == 200
    assert response.json()["total"] == 1
    assert [row["code"] for row in response.json()["items"]] == ["LOCAL_ERROR"]


def test_financial_m5_reports_are_scoped_and_read_only(client, db_session, operator_headers):
    outside = Building(code="OTHER-REVENUE", name="Other building")
    db_session.add(outside)
    db_session.flush()
    now = datetime.now(UTC)
    for building_id, revenue in ((DEFAULT_BUILDING_ID, 5000), (outside.id, 20000)):
        db_session.add(
            DailyStat(
                building_id=building_id,
                stat_date=now.date(),
                vehicle_type="CAR",
                revenue=revenue,
                occupancy_peak=8,
            )
        )
    db_session.commit()
    accountant = role_headers(client, db_session, RoleName.ACCOUNTANT)
    params = {"building_id": str(DEFAULT_BUILDING_ID)}

    reports = client.get("/api/v1/m5/daily-stats", params=params, headers=accountant)
    assert reports.status_code == 200
    assert reports.json() == [
        {
            "stat_date": now.date().isoformat(),
            "vehicle_type": "CAR",
            "entries": 0,
            "exits": 0,
            "revenue": 5000,
        }
    ]
    report_csv = client.get("/api/v1/m5/daily-stats.csv", params=params, headers=accountant)
    assert report_csv.status_code == 200
    assert report_csv.content.decode("utf-8-sig").splitlines()[0].split(",") == [
        "stat_date",
        "vehicle_type",
        "entries",
        "exits",
        "revenue",
    ]
    report_pdf = client.get("/api/v1/m5/daily-stats.pdf", params=params, headers=accountant)
    assert report_pdf.status_code == 200 and report_pdf.content.startswith(b"%PDF-")
    shift_params = {
        **params,
        "start": (now - timedelta(hours=1)).isoformat(),
        "end": now.isoformat(),
    }
    assert (
        client.get("/api/v1/m5/cash-shifts", params=shift_params, headers=accountant).status_code
        == 200
    )
    for path in ("daily-stats", "daily-stats.csv", "daily-stats.pdf", "cash-shifts"):
        query = shift_params if path == "cash-shifts" else params
        assert (
            client.get(f"/api/v1/m5/{path}", params=query, headers=operator_headers).status_code
            == 403
        )
    assert (
        client.get(
            "/api/v1/m5/daily-stats", params={"building_id": str(outside.id)}, headers=accountant
        ).status_code
        == 403
    )
    assert client.get("/api/v1/m5/devices", params=params, headers=accountant).status_code == 403
    assert (
        client.post(
            "/api/v1/m5/daily-stats/rebuild",
            params={**params, "day": now.date().isoformat()},
            headers=accountant,
        ).status_code
        == 403
    )


def test_m5_revenue_today_returns_all_paid_methods_and_enforces_scope(
    client, db_session, operator_headers, admin_token
):
    from app.modules.checkin.models import ParkingTransaction
    from app.modules.pricing.models import Invoice, Payment, PricingVersion

    outside = Building(code="OTHER-REV-TODAY", name="Other building")
    db_session.add(outside)
    db_session.flush()
    now = datetime.now(UTC)
    lane = db_session.scalar(select(Lane).where(Lane.direction == LaneDirection.IN))
    admin_user = db_session.scalar(select(User).where(User.username == "admin"))
    versions: dict = {}

    def seed_payment(building_id, amount_vnd, method, status, plate_suffix):
        version = versions.get(building_id)
        if version is None:
            version = PricingVersion(
                building_id=building_id,
                version_number=1,
                active_from=now - timedelta(days=1),
                created_by_id=admin_user.id,
            )
            db_session.add(version)
            db_session.flush()
            versions[building_id] = version
        tx = ParkingTransaction(
            building_id=building_id,
            lane_id=lane.id,
            license_plate=f"30A{plate_suffix}",
            normalized_plate=f"30A{plate_suffix}",
            check_in_time=now - timedelta(hours=1),
            status="EXITED",
            source="MANUAL_ENTRY",
            idempotency_key=f"tx-rev-{plate_suffix}",
            request_fingerprint=plate_suffix.ljust(64, "0"),
        )
        db_session.add(tx)
        db_session.flush()
        invoice = Invoice(
            building_id=building_id,
            transaction_id=tx.id,
            price_version_id=version.id,
            status="PAID" if status == "PAID" else "OPEN",
            check_out_time=now,
            total_vnd=amount_vnd,
            lines=[],
        )
        db_session.add(invoice)
        db_session.flush()
        db_session.add(
            Payment(
                building_id=building_id,
                invoice_id=invoice.id,
                idempotency_key=f"rev-{plate_suffix}",
                method=method,
                status=status,
                amount_vnd=amount_vnd,
                confirmed_at=now if status == "PAID" else None,
            )
        )

    seed_payment(DEFAULT_BUILDING_ID, 25000, "CASH", "PAID", "10001")
    seed_payment(DEFAULT_BUILDING_ID, 40000, "VIETQR_MOCK", "PAID", "10002")
    seed_payment(DEFAULT_BUILDING_ID, 99000, "CASH", "PENDING", "10003")
    seed_payment(outside.id, 70000, "CASH", "PAID", "20001")
    db_session.commit()

    building_admin = role_headers(client, db_session, RoleName.BUILDING_ADMIN)
    accountant = role_headers(client, db_session, RoleName.ACCOUNTANT)
    system = {"Authorization": f"Bearer {admin_token}"}

    # BUILDING_ADMIN & ACCOUNTANT see only their building's PAID payments (CASH + VIETQR_MOCK)
    for headers in (building_admin, accountant):
        resp = client.get("/api/v1/m5/revenue-today", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["building_id"] == str(DEFAULT_BUILDING_ID)
        assert body["revenue_vnd"] == 65000
        assert body["paid_count"] == 2

    # BUILDING_ADMIN cannot query outside building
    assert (
        client.get(
            "/api/v1/m5/revenue-today",
            params={"building_id": str(outside.id)},
            headers=building_admin,
        ).status_code
        == 403
    )

    # OPERATOR lacks view_revenue permission
    assert client.get("/api/v1/m5/revenue-today", headers=operator_headers).status_code == 403

    # SYSTEM_ADMIN gets aggregated total across all buildings when building_id is omitted
    all_resp = client.get("/api/v1/m5/revenue-today", headers=system)
    assert all_resp.status_code == 200, all_resp.text
    assert all_resp.json()["revenue_vnd"] == 135000
    assert all_resp.json()["paid_count"] == 3

    # SYSTEM_ADMIN can filter to one specific building
    scoped_resp = client.get(
        "/api/v1/m5/revenue-today",
        params={"building_id": str(outside.id)},
        headers=system,
    )
    assert scoped_resp.status_code == 200, scoped_resp.text
    assert scoped_resp.json()["revenue_vnd"] == 70000
    assert scoped_resp.json()["paid_count"] == 1
