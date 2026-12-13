import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.alpr.errors import ALPRDependencyError
from app.modules.operations.models import ErrorEvent


@pytest.mark.parametrize(
    "method,path,code,status",
    [
        ("get", "/missing", "NOT_FOUND", 404),
        ("post", "/health/live", "METHOD_NOT_ALLOWED", 405),
        ("get", "/api/v1/auth/me", "UNAUTHENTICATED", 401),
    ],
)
def test_http_errors_use_shared_contract(client, method, path, code, status):
    response = getattr(client, method)(path, headers={"X-Correlation-ID": "contract-check"})
    assert response.status_code == status
    assert response.json()["code"] == code
    assert set(response.json()) == {"code", "message", "details", "correlation_id"}
    assert response.json()["correlation_id"] == response.headers["X-Correlation-ID"]
    if status == 405:
        assert "GET" in response.headers["allow"]


def test_unexpected_error_has_correlation_header(app):
    @app.get("/failure")
    def failure():
        raise RuntimeError("private implementation detail")

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.get("/failure", headers={"X-Correlation-ID": "failure-check"})
    assert response.status_code == 500
    assert response.headers["X-Correlation-ID"] == response.json()["correlation_id"]
    assert "private implementation" not in response.text


def test_unexpected_error_is_readable_by_local_frontend(app):
    @app.get("/cors-failure")
    def failure():
        raise RuntimeError("private implementation detail")

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.get(
            "/cors-failure",
            headers={"Origin": "http://localhost:5173", "X-Correlation-ID": "cors-failure-check"},
        )
    assert response.status_code == 500
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "X-Correlation-ID" in response.headers["access-control-expose-headers"]
    assert response.headers["X-Correlation-ID"] == response.json()["correlation_id"]
    assert response.json()["code"] == "INTERNAL_SERVER_ERROR"


def test_cors_preflight_has_correlation_id(client):
    response = client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,authorization",
            "X-Correlation-ID": "preflight-check",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert response.headers["X-Correlation-ID"] == "preflight-check"


def test_cors_exposes_correlation_id(client):
    response = client.get("/health/live", headers={"Origin": "http://localhost:5173"})
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "X-Correlation-ID" in response.headers["access-control-expose-headers"]


def test_fire_runtime_outage_is_reported_without_persisting_each_frame(
    client, db_session, operator_headers, monkeypatch
):
    class UnavailableFireRuntime:
        def process_frame(self, *args, **kwargs):
            raise ALPRDependencyError("private model path")

    monkeypatch.setattr(client.app.state, "fire_runtime", UnavailableFireRuntime())
    for _ in range(2):
        response = client.post(
            "/api/v1/alpr/fire-detection",
            headers=operator_headers,
            data={"camera_id": "entry"},
            files={"image": ("frame.jpg", b"frame", "image/jpeg")},
        )
        assert response.status_code == 503
        assert response.json()["code"] == "FIRE_RUNTIME_NOT_READY"
        assert "private model path" not in response.text
    assert (
        db_session.scalar(select(ErrorEvent.id).where(ErrorEvent.code == "FIRE_RUNTIME_NOT_READY"))
        is None
    )
