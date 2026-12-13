from sqlalchemy import select

from app.modules.audit_logs.models import AuditLog
from app.modules.audit_logs.service import log_action
from app.modules.buildings.models import DEFAULT_BUILDING_ID


def test_admin_user_management_and_operator_rbac(
    client, db_session, default_building_admin_headers, operator_headers
):
    headers = default_building_admin_headers
    payload = {
        "username": " New.Operator ",
        "display_name": "New Operator",
        "password": "test-password-2026",
        "email": " NEW@EXAMPLE.COM ",
        "role": "OPERATOR",
    }
    created = client.post("/api/v1/users", json=payload, headers=headers)
    assert created.status_code == 201, created.text
    user = created.json()
    assert user["username"] == "new.operator"
    assert user["email"] == "new@example.com"
    assert "password_hash" not in user
    assert "password" not in user
    assert client.get(f"/api/v1/users/{user['id']}", headers=headers).status_code == 200
    assert (
        len(client.get("/api/v1/users?q=new&active=true&role=OPERATOR", headers=headers).json())
        == 1
    )
    assert client.post("/api/v1/users", json=payload, headers=headers).status_code == 409
    updated = client.patch(
        f"/api/v1/users/{user['id']}", json={"active": False, "email": None}, headers=headers
    )
    assert updated.status_code == 200
    assert updated.json()["is_active"] is False
    assert updated.json()["email"] is None
    login = client.post(
        "/api/v1/auth/login", json={"username": "new.operator", "password": payload["password"]}
    )
    assert login.status_code == 401
    assert client.get("/api/v1/users", headers=operator_headers).status_code == 403
    assert (
        client.patch(
            f"/api/v1/users/{user['id']}", json={"role": "SYSTEM_ADMIN"}, headers=operator_headers
        ).status_code
        == 403
    )
    assert client.get("/api/v1/roles", headers=headers).status_code == 200
    assert client.get("/api/v1/users").status_code == 401
    audit = db_session.scalars(select(AuditLog).where(AuditLog.entity_type == "User")).all()
    assert len(audit) == 2
    assert payload["password"] not in str([row.new_value for row in audit])


def test_audit_records_correlation_id_and_recursively_redacts_secrets(
    client, db_session, admin_token
):
    headers = {
        "Authorization": f"Bearer {admin_token}",
        "X-Correlation-ID": "audit-correlation-123",
    }
    created = client.post(
        "/api/v1/users",
        headers=headers,
        json={
            "username": "audit-user",
            "display_name": "Audit User",
            "password": "temporary-password-123",
            "role": "BUILDING_ADMIN",
            "building_id": str(DEFAULT_BUILDING_ID),
        },
    )
    assert created.status_code == 201, created.text
    audit = db_session.scalar(select(AuditLog).where(AuditLog.entity_id == created.json()["id"]))
    assert audit.correlation_id == "audit-correlation-123"

    nested = log_action(
        db_session,
        None,
        "TEST_REDACTION",
        "Test",
        "nested",
        new_value={"profile": {"access_token": "do-not-store", "safe": "value"}},
    )
    db_session.commit()
    assert nested.new_value == {"profile": {"access_token": "[REDACTED]", "safe": "value"}}


def test_system_admin_manages_building_admins_only(
    client, admin_token, default_building_admin_headers, operator_headers
):
    system = {"Authorization": f"Bearer {admin_token}"}
    manager = client.get("/api/v1/auth/me", headers=default_building_admin_headers).json()
    operator = client.get("/api/v1/auth/me", headers=operator_headers).json()
    manager_path = f"/api/v1/users/{manager['id']}"
    staff_path = f"/api/v1/users/{operator['id']}"

    assert [row["id"] for row in client.get("/api/v1/users", headers=system).json()] == [
        manager["id"]
    ]
    assert client.get("/api/v1/users?role=OPERATOR", headers=system).json() == []
    assert client.get(manager_path, headers=system).status_code == 200
    assert client.get(staff_path, headers=system).status_code == 403
    assert client.patch(staff_path, headers=system, json={"active": False}).status_code == 403
    assert client.post(f"{staff_path}/revoke-sessions", headers=system).status_code == 403

    account = {
        "username": "new-team-member",
        "display_name": "New Team Member",
        "password": "test-password-2026",
        "building_id": str(DEFAULT_BUILDING_ID),
    }
    for role in ("OPERATOR", "ACCOUNTANT", "SYSTEM_ADMIN"):
        response = client.post("/api/v1/users", headers=system, json={**account, "role": role})
        assert response.status_code == 403
        assert response.json()["code"] == "FORBIDDEN"
    response = client.post(
        "/api/v1/users",
        headers=system,
        json={**account, "role": "BUILDING_ADMIN", "building_id": None},
    )
    assert response.status_code == 422
    assert response.json()["code"] == "BUILDING_REQUIRED"
    assert client.patch(manager_path, headers=system, json={"role": "OPERATOR"}).status_code == 403
    assert (
        client.patch(manager_path, headers=system, json={"display_name": "New name"}).status_code
        == 200
    )
    assert client.post(f"{manager_path}/revoke-sessions", headers=system).status_code == 200
    assert client.get("/api/v1/auth/me", headers=default_building_admin_headers).status_code == 401
    assert client.get("/api/v1/auth/me", headers=operator_headers).status_code == 200


def test_admin_cannot_disable_or_demote_self(client, admin_token):
    headers = {"Authorization": f"Bearer {admin_token}"}
    admin = client.get("/api/v1/auth/me", headers=headers).json()
    for payload in ({"active": False}, {"role": "OPERATOR"}):
        response = client.patch(f"/api/v1/users/{admin['id']}", json=payload, headers=headers)
        assert response.status_code == 409
        assert response.json()["code"] == "SELF_ACCESS_CHANGE"
    invalid = client.patch(
        f"/api/v1/users/{admin['id']}", json={"display_name": None}, headers=headers
    )
    assert invalid.status_code == 422


def test_profile_edit_preserves_token_but_role_change_revokes_it(
    client, default_building_admin_headers, operator_headers
):
    account = client.get("/api/v1/auth/me", headers=operator_headers).json()
    admin_headers = default_building_admin_headers
    path = f"/api/v1/users/{account['id']}"
    edited = client.patch(
        path,
        headers=admin_headers,
        json={"display_name": "Renamed operator", "role": "OPERATOR", "active": True},
    )
    assert edited.status_code == 200, edited.text
    current = client.get("/api/v1/auth/me", headers=operator_headers)
    assert current.status_code == 200
    assert current.json()["display_name"] == "Renamed operator"

    changed = client.patch(path, headers=admin_headers, json={"role": "ACCOUNTANT"})
    assert changed.status_code == 200, changed.text
    assert client.get("/api/v1/auth/me", headers=operator_headers).status_code == 401


def test_public_registration_is_disabled_and_cannot_assign_admin(client):
    payload = {"username": "visitor", "display_name": "Visitor", "password": "Visitor123"}
    assert client.post("/api/v1/auth/register", json=payload).status_code == 403
    client.app.state.settings.public_registration_enabled = True
    assert (
        client.post("/api/v1/auth/register", json={**payload, "role": "SYSTEM_ADMIN"}).status_code
        == 422
    )
    registered = client.post("/api/v1/auth/register", json=payload)
    assert registered.status_code == 403
    assert registered.json()["code"] == "REGISTRATION_DISABLED"
