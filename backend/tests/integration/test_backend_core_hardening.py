"""Regression tests for Backend Core SaaS RBAC, audit, checkout, CSV, and demo seed fixes."""

import csv
import io
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import select

from app.core.security import hash_password
from app.modules.audit_logs.models import AuditLog
from app.modules.buildings.models import DEFAULT_BUILDING_ID, Building, ParkingLot, UserBuilding
from app.modules.checkin.models import ParkingTransaction
from app.modules.lanes.models import Lane, LaneDirection
from app.modules.lot_settings.schemas import default_settings
from app.modules.operations.models import Notification
from app.modules.users.models import Role, User
from app.modules.users.schemas import RoleName
from scripts.seed_demo_environment import (
    DEMO_ACCOUNTANT_USERNAME,
    apply_demo_environment,
)
from tests.conftest import login


def _create_role_headers(
    client, db_session, role_name: RoleName, *, building_id: UUID = DEFAULT_BUILDING_ID
) -> tuple[dict[str, str], User]:
    role = db_session.scalar(select(Role).where(Role.name == role_name.value))
    username = f"hardening_{role_name.value.lower()}_{uuid4().hex[:6]}"
    password = "hardening-password-123"
    user = User(
        username=username,
        display_name=f"Test {role_name.value}",
        password_hash=hash_password(password),
        role=role,
        is_active=True,
    )
    db_session.add(user)
    db_session.flush()
    if role_name != RoleName.SYSTEM_ADMIN:
        db_session.add(UserBuilding(user_id=user.id, building_id=building_id))
    db_session.commit()
    token = login(client, username, password)["access_token"]
    return {"Authorization": f"Bearer {token}"}, user


def _get_lane(
    db_session, direction: LaneDirection, building_id: UUID = DEFAULT_BUILDING_ID
) -> Lane:
    return db_session.scalar(
        select(Lane).where(
            Lane.building_id == building_id,
            Lane.direction == direction,
            Lane.is_active.is_(True),
        )
    )


def test_system_admin_revoke_building_admin_scopes_notification_and_audit(
    client, db_session, admin_token
):
    sys_headers = {"Authorization": f"Bearer {admin_token}"}
    b_res = client.post(
        "/api/v1/buildings",
        json={"code": f"B2-{uuid4().hex[:6]}", "name": "Building Two", "address": "Hanoi"},
        headers=sys_headers,
    )
    assert b_res.status_code == 201, b_res.text
    b2_id = UUID(b_res.json()["id"])

    # Verify CREATE_BUILDING audit includes correlation_id
    create_corr = b_res.headers.get("X-Correlation-ID")
    create_audit = db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "CREATE_BUILDING",
            AuditLog.entity_id == str(b2_id),
        )
    )
    assert create_audit is not None
    assert create_audit.building_id == b2_id
    assert create_audit.correlation_id == create_corr

    ba_headers, ba_user = _create_role_headers(
        client, db_session, RoleName.BUILDING_ADMIN, building_id=b2_id
    )
    assert ba_headers

    revoke_res = client.post(f"/api/v1/users/{ba_user.id}/revoke-sessions", headers=sys_headers)
    assert revoke_res.status_code == 200, revoke_res.text

    db_session.expire_all()
    notif = db_session.scalar(
        select(Notification).where(
            Notification.user_id == ba_user.id, Notification.title == "Account security"
        )
    )
    assert notif is not None
    assert notif.building_id == b2_id

    audit = db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "REVOKE_SESSIONS", AuditLog.entity_id == str(ba_user.id)
        )
    )
    assert audit is not None
    assert audit.building_id == b2_id
    assert audit.old_value["token_version"] == 0
    assert audit.new_value["token_version"] == 1
    assert audit.correlation_id == revoke_res.headers.get("X-Correlation-ID")


def test_patch_user_profile_fields_do_not_revoke_active_sessions(
    client, db_session, default_building_admin_headers
):
    op_headers, op_user = _create_role_headers(client, db_session, RoleName.OPERATOR)

    # Simulate UI edit submitting unchanged role & active alongside updated display_name
    patch_res = client.patch(
        f"/api/v1/users/{op_user.id}",
        json={
            "display_name": "Updated Operator Name",
            "email": "updated.op@example.com",
            "role": "OPERATOR",
            "active": True,
        },
        headers=default_building_admin_headers,
    )
    assert patch_res.status_code == 200, patch_res.text

    # Existing session token remains valid when role/active/password did not change
    me_res = client.get("/api/v1/auth/me", headers=op_headers)
    assert me_res.status_code == 200
    assert me_res.json()["display_name"] == "Updated Operator Name"

    # Changing role DOES revoke the active token
    role_change = client.patch(
        f"/api/v1/users/{op_user.id}",
        json={"role": "ACCOUNTANT"},
        headers=default_building_admin_headers,
    )
    assert role_change.status_code == 200
    assert client.get("/api/v1/auth/me", headers=op_headers).status_code == 401


def test_invalid_building_admin_and_profile_inputs_return_422(
    client, admin_token, operator_headers
):
    sys_headers = {"Authorization": f"Bearer {admin_token}"}

    bad_admin = client.post(
        f"/api/v1/buildings/{DEFAULT_BUILDING_ID}/admins",
        json={"username": "bad name!", "display_name": "Admin", "email": "not-an-email"},
        headers=sys_headers,
    )
    assert bad_admin.status_code == 422
    assert bad_admin.json()["code"] == "VALIDATION_ERROR"

    bad_profile = client.patch(
        "/api/v1/auth/me",
        json={"display_name": "   ", "email": "invalid-email"},
        headers=operator_headers,
    )
    assert bad_profile.status_code == 422
    assert bad_profile.json()["code"] == "VALIDATION_ERROR"


def test_saas_system_admin_blocked_from_tenant_gate_operations(
    client, db_session, admin_token, operator_headers
):
    sys_headers = {"Authorization": f"Bearer {admin_token}"}
    in_lane = _get_lane(db_session, LaneDirection.IN)
    out_lane = _get_lane(db_session, LaneDirection.OUT)

    checkin_res = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(in_lane.id), "license_plate": "30A-551.11"},
        headers={**operator_headers, "Idempotency-Key": f"saas-in-{uuid4()}"},
    )
    assert checkin_res.status_code == 201
    tx_id = checkin_res.json()["transaction"]["id"]

    # SYSTEM_ADMIN cannot operate tenant checkout, payments, barriers, or emergency exits
    assert (
        client.post(
            "/api/v1/parking/check-out/preview",
            json={"license_plate": "30A-551.11", "exit_lane_id": str(out_lane.id)},
            headers=sys_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/parking/check-out",
            json={"session_id": tx_id, "exit_lane_id": str(out_lane.id)},
            headers={**sys_headers, "Idempotency-Key": f"saas-out-{uuid4()}"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/parking/sessions/{tx_id}/payments",
            json={"payment_method": "CASH", "amount": 0},
            headers=sys_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/gates/{out_lane.id}/open",
            json={"trigger_reason": "NORMAL"},
            headers=sys_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/gates/{out_lane.id}/emergency-open",
            headers=sys_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/gates/{out_lane.id}/close",
            json={"reason": "VEHICLE_PASSED"},
            headers=sys_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/emergency/lanes/{out_lane.id}/open",
            json={"reason": "PCCC"},
            headers=sys_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/checkout/emergency",
            json={"lane_id": str(out_lane.id), "license_plate": "30A-551.11", "reason": "PCCC"},
            headers=sys_headers,
        ).status_code
        == 403
    )
    # SYSTEM_ADMIN is also blocked from check-in, lanes, detections, lifecycle, and M5 reports
    assert (
        client.post(
            "/api/v1/parking/check-in",
            json={"lane_id": str(in_lane.id), "license_plate": "30A-551.99"},
            headers={**sys_headers, "Idempotency-Key": f"saas-in-deny-{uuid4()}"},
        ).status_code
        == 403
    )
    assert client.get("/api/v1/parking/transactions", headers=sys_headers).status_code == 403
    assert client.get("/api/v1/parking/summary", headers=sys_headers).status_code == 403
    assert client.get("/api/v1/lanes/", headers=sys_headers).status_code == 403
    assert client.get("/api/v1/lanes/active", headers=sys_headers).status_code == 403
    assert client.get("/api/v1/alpr/detections", headers=sys_headers).status_code == 403
    assert client.get("/api/v1/lifecycle/sessions", headers=sys_headers).status_code == 403
    assert (
        client.get(
            f"/api/v1/m5/dashboard?building_id={DEFAULT_BUILDING_ID}", headers=sys_headers
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/m5/daily-stats?building_id={DEFAULT_BUILDING_ID}", headers=sys_headers
        ).status_code
        == 403
    )
    assert client.get("/api/v1/payments/reconcile", headers=sys_headers).status_code == 403
    assert client.get("/api/v1/barriers/events", headers=sys_headers).status_code == 403
    assert (
        client.get(
            f"/api/v1/pricing/customer-classes?building_id={DEFAULT_BUILDING_ID}",
            headers=sys_headers,
        ).status_code
        == 403
    )
    # SYSTEM_ADMIN audit logs must NOT expose tenant operational ParkingTransaction logs
    sys_audits = client.get(
        "/api/v1/audit-logs/?paginated=true&action=CREATE_CHECKIN", headers=sys_headers
    )
    assert sys_audits.status_code == 200
    assert sys_audits.json()["total"] == 0

    acc_headers, _ = _create_role_headers(client, db_session, RoleName.ACCOUNTANT)
    assert client.get("/api/v1/payments/reconcile", headers=acc_headers).status_code == 200
    # ACCOUNTANT sees financial-only audit logs (operational CREATE_CHECKIN is filtered out)
    acc_audits = client.get(
        "/api/v1/audit-logs/?paginated=true&action=CREATE_CHECKIN", headers=acc_headers
    )
    assert acc_audits.status_code == 200
    assert acc_audits.json()["total"] == 0
    # BUILDING_ADMIN sees building-scoped operational audit logs
    ba_headers, _ = _create_role_headers(client, db_session, RoleName.BUILDING_ADMIN)
    ba_audits = client.get(
        "/api/v1/audit-logs/?paginated=true&action=CREATE_CHECKIN",
        headers=ba_headers,
    )
    assert ba_audits.status_code == 200
    assert ba_audits.json()["total"] >= 1


def test_fire_detector_does_not_replay_stale_alarm_on_clean_frame():
    from types import SimpleNamespace
    from unittest.mock import MagicMock

    import numpy as np

    from app.alpr.fire_provider import FireSmokeDetectorRuntime

    runtime = FireSmokeDetectorRuntime.__new__(FireSmokeDetectorRuntime)
    runtime.fire_confidence = 0.45
    runtime.smoke_confidence = 0.40
    runtime.temporal_debounce_frames = 1
    runtime.temporal_window_seconds = 3.0
    runtime.smoke_persistence_seconds = 2.5
    runtime.device = "cpu"
    import collections
    import threading

    runtime._inference_lock = threading.Lock()
    runtime._history = collections.defaultdict(lambda: collections.deque(maxlen=30))
    runtime._ensure_loaded = lambda: None

    class _FakeBoxes:
        def __init__(self, cls, conf, xyxy):
            self.cls = cls
            self.conf = conf
            self.xyxy = xyxy

        def __len__(self):
            return len(self.cls)

    fake_fire_box = _FakeBoxes(cls=[0], conf=[0.85], xyxy=[[10, 10, 120, 120]])
    empty_boxes = _FakeBoxes(cls=[], conf=[], xyxy=[])

    mock_model = MagicMock()
    mock_model.names = {0: "fire", 1: "smoke"}
    mock_model.predict.side_effect = [
        [SimpleNamespace(boxes=fake_fire_box)],
        [SimpleNamespace(boxes=empty_boxes)],
    ]
    runtime._model = mock_model

    frame = np.zeros((200, 200, 3), dtype=np.uint8)
    first = runtime.process_frame(
        frame, "CAM-1", settings={"temporal_debounce_frames": 1}, timestamp=1000.0
    )
    assert len(first) == 1 and first[0].event_type == "FIRE"

    # 0.2s later, a completely safe frame must NOT replay the stale fire event
    second = runtime.process_frame(
        frame, "CAM-1", settings={"temporal_debounce_frames": 1}, timestamp=1000.2
    )
    assert second == []


def test_alpr_endpoint_does_not_leak_rejected_raw_ocr_as_normalized_plate(
    client, operator_headers, monkeypatch
):
    from io import BytesIO
    from unittest.mock import MagicMock

    from PIL import Image

    from app.alpr.schema import ALPRResult, BoundingBox

    mock_service = MagicMock()
    mock_service.process_detection.return_value = ALPRResult(
        plate_number=None,
        raw_plate="FIM2",
        normalized_plate=None,
        confidence=0.0,
        processing_time_ms=40,
        bbox=BoundingBox(x1=10, y1=10, x2=80, y2=40),
        requires_confirmation=True,
    )
    monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_service)

    buf = BytesIO()
    Image.new("RGB", (64, 64), color="gray").save(buf, format="JPEG")
    buf.seek(0)
    res = client.post(
        "/api/v1/alpr/detections",
        files={"image": ("oblique.jpg", buf, "image/jpeg")},
        data={"lane_id": "LANE-1"},
        headers=operator_headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["raw_plate"] == "FIM2"
    assert body["normalized_plate"] is None
    assert body["normalized_plate_number"] is None


def test_accountant_blocked_from_session_image_download(client, db_session, operator_headers):
    in_lane = _get_lane(db_session, LaneDirection.IN)
    checkin_res = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(in_lane.id), "license_plate": "30A-552.22"},
        headers={**operator_headers, "Idempotency-Key": f"img-acc-{uuid4()}"},
    )
    assert checkin_res.status_code == 201
    tx_id = checkin_res.json()["transaction"]["id"]

    acc_headers, _ = _create_role_headers(client, db_session, RoleName.ACCOUNTANT)
    res = client.get(
        f"/api/v1/parking/sessions/{tx_id}/images/entry/sample.jpg",
        headers=acc_headers,
    )
    assert res.status_code == 403


def test_barrier_open_and_emergency_write_audit_logs_and_reject_manual_payment_reason(
    client, db_session, operator_headers
):
    out_lane = _get_lane(db_session, LaneDirection.OUT)

    bad = client.post(
        f"/api/v1/gates/{out_lane.id}/open",
        json={"trigger_reason": "PAYMENT_RECEIVED"},
        headers=operator_headers,
    )
    assert bad.status_code == 422
    assert bad.json()["code"] == "INVALID_TRIGGER_REASON"

    manual = client.post(
        f"/api/v1/gates/{out_lane.id}/open",
        json={"trigger_reason": "NORMAL"},
        headers=operator_headers,
    )
    assert manual.status_code == 200
    manual_id = manual.json()["id"]

    emg = client.post(
        f"/api/v1/gates/{out_lane.id}/emergency-open",
        json={"reason": "PCCC_DRILL"},
        headers=operator_headers,
    )
    assert emg.status_code == 200
    emg_id = emg.json()["id"]

    db_session.expire_all()
    manual_audit = db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "BARRIER_MANUAL_OPEN", AuditLog.entity_id == manual_id
        )
    )
    emg_audit = db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "BARRIER_EMERGENCY_OPEN", AuditLog.entity_id == emg_id
        )
    )
    assert manual_audit is not None and manual_audit.building_id == DEFAULT_BUILDING_ID
    assert emg_audit is not None and emg_audit.building_id == DEFAULT_BUILDING_ID


def test_active_ticket_code_unique_scoped_per_building(
    client, db_session, admin_token, operator_headers
):
    sys_headers = {"Authorization": f"Bearer {admin_token}"}
    b2_res = client.post(
        "/api/v1/buildings",
        json={"code": f"BIKE-{uuid4().hex[:6]}", "name": "Bike Building 2", "address": "Hanoi"},
        headers=sys_headers,
    )
    assert b2_res.status_code == 201
    b2_id = UUID(b2_res.json()["id"])

    # Configure Building 2 lot capacities and lanes so it is ready for entry
    lot2 = db_session.scalar(select(ParkingLot).where(ParkingLot.building_id == b2_id))
    cfg2 = default_settings(db_session.get(Building, b2_id))
    cfg2.ai.plate_confidence = 0.85
    for cap in cfg2.capacities.values():
        cap.physical_capacity = 50
        cap.safe_capacity = 50
    lot2.settings = cfg2.model_dump(mode="json")
    b2_in = Lane(
        building_id=b2_id, name="B2_IN_01", direction=LaneDirection.IN, video_source="test"
    )
    b2_out = Lane(
        building_id=b2_id, name="B2_OUT_01", direction=LaneDirection.OUT, video_source="test"
    )
    db_session.add_all([b2_in, b2_out])
    db_session.commit()

    op2_headers, _ = _create_role_headers(client, db_session, RoleName.OPERATOR, building_id=b2_id)
    in_lane_1 = _get_lane(db_session, LaneDirection.IN, DEFAULT_BUILDING_ID)
    shared_ticket = f"BIKE-{uuid4().hex[:6].upper()}"

    # Building 1 checks in bicycle with shared_ticket
    r1 = client.post(
        "/api/v1/parking/check-in",
        json={
            "lane_id": str(in_lane_1.id),
            "vehicle_type": "BICYCLE",
            "ticket_code": shared_ticket,
        },
        headers={**operator_headers, "Idempotency-Key": f"b1-bike-{uuid4()}"},
    )
    assert r1.status_code == 201, r1.text

    # Duplicate inside Building 1 is rejected
    r1_dup = client.post(
        "/api/v1/parking/check-in",
        json={
            "lane_id": str(in_lane_1.id),
            "vehicle_type": "BICYCLE",
            "ticket_code": shared_ticket,
        },
        headers={**operator_headers, "Idempotency-Key": f"b1-bike-dup-{uuid4()}"},
    )
    assert r1_dup.status_code == 409
    assert r1_dup.json()["code"] == "TICKET_ALREADY_ACTIVE"

    # Building 2 can check in its own bicycle using the same ticket_code
    r2 = client.post(
        "/api/v1/parking/check-in",
        json={
            "lane_id": str(b2_in.id),
            "vehicle_type": "BICYCLE",
            "ticket_code": shared_ticket,
        },
        headers={**op2_headers, "Idempotency-Key": f"b2-bike-{uuid4()}"},
    )
    assert r2.status_code == 201, r2.text


def test_export_sessions_csv_sanitizes_formulas_strips_tags_and_audits(
    client, db_session, operator_headers, default_building_admin_headers
):
    in_lane = _get_lane(db_session, LaneDirection.IN)
    out_lane = _get_lane(db_session, LaneDirection.OUT)
    plate = "30A-771.23"

    r_in = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(in_lane.id), "license_plate": plate, "notes": "=CMD|' /C calc'!A0"},
        headers={**operator_headers, "Idempotency-Key": f"csv-in-{uuid4()}"},
    )
    assert r_in.status_code == 201
    tx_id = UUID(r_in.json()["transaction"]["id"])

    tx = db_session.get(ParkingTransaction, tx_id)
    tx.check_in_time = datetime.now(UTC) - timedelta(hours=2)
    tx.notes = "=CMD|' /C calc'!A0"
    db_session.commit()

    r_out = client.post(
        "/api/v1/parking/check-out",
        json={"license_plate": plate, "exit_lane_id": str(out_lane.id), "payment_method": "CASH"},
        headers={**operator_headers, "Idempotency-Key": f"csv-out-{uuid4()}"},
    )
    assert r_out.status_code == 200, r_out.text

    res = client.get(
        f"/api/v1/lifecycle/sessions/export-csv?license_plate={plate}",
        headers=default_building_admin_headers,
    )
    assert res.status_code == 200, res.text
    rows = list(csv.DictReader(io.StringIO(res.content.decode("utf-8-sig"))))
    assert len(rows) == 1
    row = rows[0]
    assert row["Phương thức thanh toán"] == "CASH"
    assert row["Trạng thái thanh toán"] == "PAID"
    # Integer VND without formatting commas
    assert row["Phí (VNĐ)"].isdigit()
    # Formula injection neutralized and internal [CHECKOUT_KEY:...] stripped
    assert row["Ghi chú"].startswith("'=CMD")
    assert "[CHECKOUT_KEY:" not in row["Ghi chú"]

    db_session.expire_all()
    export_audit = db_session.scalar(
        select(AuditLog).where(AuditLog.action == "EXPORT_SESSIONS_CSV")
    )
    assert export_audit is not None
    assert export_audit.building_id == DEFAULT_BUILDING_ID


def test_override_payment_rejects_nonzero_amount_and_key_mismatch(
    client, db_session, operator_headers, default_building_admin_headers
):
    in_lane = _get_lane(db_session, LaneDirection.IN)
    out_lane = _get_lane(db_session, LaneDirection.OUT)
    plate = "30A-779.01"

    r_in = client.post(
        "/api/v1/parking/check-in",
        json={"lane_id": str(in_lane.id), "license_plate": plate},
        headers={**operator_headers, "Idempotency-Key": f"ov-in-{uuid4()}"},
    )
    tx_id = UUID(r_in.json()["transaction"]["id"])
    tx = db_session.get(ParkingTransaction, tx_id)
    tx.check_in_time = datetime.now(UTC) - timedelta(hours=2)
    tx.notes = "=CMD|' /C calc'!A0"
    db_session.commit()

    r_pending = client.post(
        "/api/v1/parking/check-out",
        json={"session_id": str(tx_id), "exit_lane_id": str(out_lane.id)},
        headers={**operator_headers, "Idempotency-Key": f"ov-pending-{uuid4()}"},
    )
    assert r_pending.status_code == 200
    assert r_pending.json()["status"] == "PAYMENT_PENDING"

    # Header vs body idempotency_key mismatch -> 422
    mismatch = client.post(
        f"/api/v1/parking/sessions/{tx_id}/payments",
        json={
            "payment_method": "OVERRIDE",
            "amount": 0,
            "override_reason": "test",
            "idempotency_key": "body-key",
        },
        headers={**default_building_admin_headers, "Idempotency-Key": "header-key"},
    )
    assert mismatch.status_code == 422
    assert mismatch.json()["code"] == "IDEMPOTENCY_KEY_MISMATCH"

    # OVERRIDE with non-zero amount -> 422
    bad_amt = client.post(
        f"/api/v1/parking/sessions/{tx_id}/payments",
        json={
            "payment_method": "OVERRIDE",
            "amount": 5000,
            "override_reason": "VIP",
        },
        headers=default_building_admin_headers,
    )
    assert bad_amt.status_code == 422
    assert bad_amt.json()["code"] == "INVALID_OVERRIDE_AMOUNT"


def test_demo_seed_preserves_accountant_password_and_isolates_custom_building(
    db_session, monkeypatch
):
    for var in (
        "DEMO_ADMIN_PASSWORD",
        "DEMO_OPERATOR_PASSWORD",
        "DEMO_SEED_PASSWORD",
        "SEED_ADMIN_PASSWORD",
        "SEED_OPERATOR_PASSWORD",
    ):
        monkeypatch.delenv(var, raising=False)

    first = apply_demo_environment(db_session)
    assert first["ready"] is True
    assert DEMO_ACCOUNTANT_USERNAME in first.get("generated_credentials", {})
    acct = db_session.scalar(select(User).where(User.username == DEMO_ACCOUNTANT_USERNAME))
    assert acct is not None
    original_hash = acct.password_hash

    # Re-running without env passwords must NOT overwrite demo_accountant's password
    second = apply_demo_environment(db_session)
    assert second["ready"] is True
    db_session.expire_all()
    acct_after = db_session.scalar(select(User).where(User.username == DEMO_ACCOUNTANT_USERNAME))
    assert acct_after.password_hash == original_hash

    # Seeding a second custom building code uses isolated usernames and zone
    alt = apply_demo_environment(db_session, building_code="ALT-DEMO-02")
    assert alt["ready"] is True
    alt_admin = db_session.scalar(select(User).where(User.username == "alt_demo_02_building_admin"))
    assert alt_admin is not None
    memberships = list(
        db_session.scalars(select(UserBuilding).where(UserBuilding.user_id == acct_after.id))
    )
    assert len(memberships) == 1


def test_m4_models_enforce_building_owned_mixin_isolation(db_session):
    """All 11 building-owned M4 pricing/billing models must enforce TenantSession isolation."""
    import pytest

    from app.core.errors import AppError
    from app.database.tenant import TenantSession
    from app.modules.buildings.models import BuildingOwnedMixin
    from app.modules.pricing.models import (
        ClassQuota,
        CustomerClass,
        GuestInvite,
        Invoice,
        ParkingZone,
        Payment,
        PricingVersion,
        Subscription,
        TicketProduct,
        Vehicle,
        VehicleAccessRule,
    )

    owned_models = (
        CustomerClass,
        ClassQuota,
        TicketProduct,
        PricingVersion,
        Vehicle,
        ParkingZone,
        VehicleAccessRule,
        Subscription,
        GuestInvite,
        Invoice,
        Payment,
    )
    for model in owned_models:
        assert issubclass(model, BuildingOwnedMixin), f"{model.__name__} missing BuildingOwnedMixin"

    building_b = Building(code=f"M4-ISO-{uuid4().hex[:6]}", name="M4 Isolation Building B")
    db_session.add(building_b)
    db_session.flush()

    class_a = CustomerClass(
        building_id=DEFAULT_BUILDING_ID,
        code=f"CLSA-{uuid4().hex[:6]}",
        name="Class A",
        discount_percent=0,
        active=True,
    )
    class_b = CustomerClass(
        building_id=building_b.id,
        code=f"CLSB-{uuid4().hex[:6]}",
        name="Class B",
        discount_percent=0,
        active=True,
    )
    db_session.add_all([class_a, class_b])
    db_session.commit()

    scoped = TenantSession(bind=db_session.get_bind())
    scoped.info["building_id"] = DEFAULT_BUILDING_ID
    try:
        visible_ids = {row.id for row in scoped.scalars(select(CustomerClass)).all()}
        assert class_a.id in visible_ids
        assert class_b.id not in visible_ids
        assert scoped.get(CustomerClass, class_b.id) is None

        scoped.add(
            ClassQuota(
                building_id=DEFAULT_BUILDING_ID,
                customer_class_id=class_b.id,
                vehicle_type="CAR",
                max_active=5,
            )
        )
        with pytest.raises(AppError) as exc:
            scoped.flush()
        assert exc.value.status_code == 403
        assert exc.value.code == "BUILDING_ACCESS_DENIED"
        scoped.rollback()
    finally:
        scoped.close()


def test_fire_detection_blocks_demo_mode_bypass_in_production(client, settings, operator_headers):
    """In production environment, client-supplied demo_mode=true cannot bypass temporal debounce."""
    from app.core.config import get_settings

    captured: dict[str, object] = {}

    class _RecordingFireRuntime:
        def process_frame(self, image_bytes, camera_id, **kwargs):
            captured["camera_id"] = camera_id
            captured["settings"] = kwargs.get("settings")
            return []

    original_runtime = getattr(client.app.state, "fire_runtime", None)
    original_override = client.app.dependency_overrides.get(get_settings)
    prod_settings = settings.model_copy(update={"environment": "production"})
    client.app.state.fire_runtime = _RecordingFireRuntime()
    client.app.dependency_overrides[get_settings] = lambda: prod_settings
    try:
        res = client.post(
            "/api/v1/alpr/fire-detection",
            headers=operator_headers,
            data={"camera_id": "cam-prod-01", "demo_mode": "true"},
            files={"image": ("frame.jpg", b"\xff\xd8\xff\xe0" + b"\x00" * 64, "image/jpeg")},
        )
        assert res.status_code == 403, res.text
        assert res.json()["code"] == "DEMO_MODE_DISABLED"
        assert captured == {}
    finally:
        if original_override is not None:
            client.app.dependency_overrides[get_settings] = original_override
        else:
            client.app.dependency_overrides.pop(get_settings, None)
        client.app.state.fire_runtime = original_runtime
