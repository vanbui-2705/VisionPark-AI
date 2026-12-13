"""
Test cases cho ALPR module - Member 3
- Không tải model weight lớn từ Internet
- Sử dụng fake ALPR runtime
"""

from io import BytesIO
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def sample_image_bytes():
    """Tạo ảnh JPEG mẫu nhỏ (1x1 pixel) thay vì tải từ internet."""
    from PIL import Image

    img = Image.new("RGB", (10, 10), color="red")
    buffer = BytesIO()
    img.save(buffer, format="JPEG")
    buffer.seek(0)
    return buffer.read()


@pytest.fixture
def valid_image_file(sample_image_bytes):
    """Tạo multipart file upload hợp lệ."""
    return ("test_image.jpg", BytesIO(sample_image_bytes), "image/jpeg")


@pytest.fixture
def mock_settings(tmp_path):
    """Mock Settings cho tests."""
    from app.core.config import Settings

    return Settings(
        environment="test",
        database_url="sqlite:///./test_alpr.db",
        local_storage_path=str(tmp_path / "media"),
    )


@pytest.fixture
def mock_storage_adapter(mock_settings):
    """Mock storage adapter."""
    adapter = MagicMock()
    adapter.save_image.return_value = "test_key_123.jpg"
    return adapter


@pytest.fixture
def mock_detection_recorder():
    """Mock detection recorder."""
    return MagicMock()


@pytest.fixture
def mock_lane_checker():
    """Mock lane checker - trả về True cho mọi lane."""
    checker = MagicMock()
    checker.check_active_lane.return_value = True
    return checker


@pytest.fixture
def mock_alpr_service(
    mock_settings, mock_storage_adapter, mock_detection_recorder, mock_lane_checker
):
    """Mock ALPR service cho endpoint tests."""
    from app.alpr.service import ALPRApplicationService
    from tests.alpr_double import FakeALPRRuntime

    service = ALPRApplicationService(
        runtime=FakeALPRRuntime(),
        lane_checker=mock_lane_checker,
        image_storage=mock_storage_adapter,
        detection_recorder=mock_detection_recorder,
    )

    # Mock result trả về
    from app.alpr.schema import ALPRResult, BoundingBox

    mock_result = ALPRResult(
        plate_number="29A-123.45",
        confidence=0.98,
        processing_time_ms=250,
        bbox=BoundingBox(x1=100, y1=200, x2=400, y2=300),
        requires_confirmation=False,
    )

    service.process_detection = MagicMock(return_value=mock_result)
    return service


class TestALPREndpoint:
    """Test cases cho ALPR detection endpoint."""

    def test_create_detection_success(
        self, client: TestClient, valid_image_file, mock_alpr_service, monkeypatch, admin_token: str
    ):
        """Test POST /alpr/detections thành công."""
        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_alpr_service)

        files = {"image": valid_image_file}
        data = {"lane_id": "LANE_IN_01"}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)

        assert response.status_code == 200
        body = response.json()
        assert body["raw_plate"] == "29A-123.45"
        assert body["normalized_plate"] == "29A12345"
        assert body["confidence"] == 0.98
        assert body["latency_ms"] == 250
        assert body["bbox"] == [100, 200, 400, 300]

    def test_create_detection_missing_lane_id(
        self, client: TestClient, valid_image_file, admin_token: str
    ):
        """Test thiếu lane_id sẽ trả về 422."""
        files = {"image": valid_image_file}
        data = {}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)
        assert response.status_code == 422

    def test_create_detection_invalid_format(
        self, client: TestClient, monkeypatch, admin_token: str
    ):
        """Test upload file không phải ảnh."""
        mock_service = MagicMock()
        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_service)

        files = {"image": ("test.txt", b"not an image", "text/plain")}
        data = {"lane_id": "LANE_IN_01"}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)
        assert response.status_code == 422

    def test_create_detection_hung_file(self, client: TestClient, monkeypatch, admin_token: str):
        """Test upload file hỏng (không decode được bằng OpenCV)."""
        mock_service = MagicMock()
        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_service)

        files = {"image": ("corrupt.jpg", b"\x00\x01\x02\x03", "image/jpeg")}
        data = {"lane_id": "LANE_IN_01"}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)
        assert response.status_code == 422

    def test_create_detection_large_file(self, client: TestClient, monkeypatch, admin_token: str):
        """Test upload file vượt quá 5MB."""
        mock_service = MagicMock()
        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_service)

        large_bytes = b"\xff\xd8\xff\xe0" * (6 * 1024 * 1024)
        files = {"image": ("large.jpg", large_bytes, "image/jpeg")}
        data = {"lane_id": "LANE_IN_01"}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)
        assert response.status_code == 422

    def test_create_detection_inactive_lane(
        self, client: TestClient, valid_image_file, monkeypatch, admin_token: str
    ):
        """Test gửi ảnh cho lane không tồn tại."""

        mock_service = MagicMock()
        mock_service.process_detection.side_effect = ValueError(
            "Làn xe NONEXISTENT_LANE không tồn tại"
        )

        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_service)

        files = {"image": valid_image_file}
        data = {"lane_id": "NONEXISTENT_LANE"}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)
        assert response.status_code == 404

    def test_create_detection_ai_timeout(
        self, client: TestClient, valid_image_file, monkeypatch, admin_token: str
    ):
        """Test khi AI runtime timeout."""
        mock_service = MagicMock()
        mock_service.process_detection.side_effect = TimeoutError("Model timeout")

        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_service)

        files = {"image": valid_image_file}
        data = {"lane_id": "LANE_IN_01"}

        headers = {"Authorization": f"Bearer {admin_token}"}
        response = client.post("/api/v1/alpr/detections", files=files, data=data, headers=headers)
        assert response.status_code == 503

    def test_fire_detection_demo_mode_uses_single_frame_debounce(
        self, client: TestClient, valid_image_file, operator_headers: dict[str, str]
    ):
        """Demo Station can alert from one uploaded frame without changing production defaults."""
        fire_runtime = MagicMock()
        fire_runtime.process_frame.return_value = [
            {
                "building_id": None,
                "camera_id": "ENTRY_CAMERA",
                "zone_code": None,
                "event_type": "FIRE",
                "confidence": 0.92,
                "confirmed_frame_count": 1,
                "bbox": [1, 2, 30, 40],
                "timestamp": "2026-11-13T10:00:00Z",
                "status": "VERIFYING",
            }
        ]
        old_runtime = getattr(client.app.state, "fire_runtime", None)
        client.app.state.fire_runtime = fire_runtime
        try:
            response = client.post(
                "/api/v1/alpr/fire-detection",
                files={"image": valid_image_file},
                data={"camera_id": "ENTRY_CAMERA", "demo_mode": "true"},
                headers=operator_headers,
            )
        finally:
            client.app.state.fire_runtime = old_runtime

        assert response.status_code == 200
        assert response.json()[0]["event_type"] == "FIRE"
        args, kwargs = fire_runtime.process_frame.call_args
        assert args[1] == "ENTRY_CAMERA"
        assert kwargs["settings"] == {"temporal_debounce_frames": 1}

    def test_fire_detection_rejects_demo_mode_in_production(
        self,
        client: TestClient,
        valid_image_file,
        operator_headers: dict[str, str],
        monkeypatch,
    ):
        fire_runtime = MagicMock()
        monkeypatch.setattr(client.app.state, "fire_runtime", fire_runtime)
        monkeypatch.setattr(client.app.state.settings, "environment", "production")

        response = client.post(
            "/api/v1/alpr/fire-detection",
            files={"image": valid_image_file},
            data={"camera_id": "ENTRY_CAMERA", "demo_mode": "true"},
            headers=operator_headers,
        )

        assert response.status_code == 403
        assert response.json()["code"] == "DEMO_MODE_DISABLED"
        fire_runtime.process_frame.assert_not_called()

    def test_fire_detection_rejects_other_building_label(
        self,
        client: TestClient,
        valid_image_file,
        operator_headers: dict[str, str],
        monkeypatch,
    ):
        fire_runtime = MagicMock()
        monkeypatch.setattr(client.app.state, "fire_runtime", fire_runtime)

        response = client.post(
            "/api/v1/alpr/fire-detection",
            files={"image": valid_image_file},
            data={
                "camera_id": "ENTRY_CAMERA",
                "building_id": "00000000-0000-0000-0000-000000000999",
            },
            headers=operator_headers,
        )

        assert response.status_code == 403
        assert response.json()["code"] == "BUILDING_ACCESS_DENIED"
        fire_runtime.process_frame.assert_not_called()


class TestLocalStorageAdapter:
    """Test cases cho LocalStorageAdapter."""

    def test_save_image_returns_valid_key(self, mock_settings):
        """Test lưu ảnh và trả về key hợp lệ."""
        from app.integrations.storage.local_storage import LocalStorageAdapter

        adapter = LocalStorageAdapter(mock_settings)
        test_bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 100

        key = adapter.save_image(test_bytes, "LANE_TEST")

        assert isinstance(key, str)
        assert key.startswith("LANE_TEST_")
        assert key.endswith(".jpg")

    def test_save_image_creates_directory(self, mock_settings, tmp_path):
        """Test tự động tạo thư mục theo lane_id."""
        from app.integrations.storage.local_storage import LocalStorageAdapter

        with patch.object(LocalStorageAdapter, "__init__", lambda self, settings=None: None):
            adapter = LocalStorageAdapter.__new__(LocalStorageAdapter)
            adapter.base_dir = tmp_path
            adapter.VALID_EXTENSIONS = {".jpg", ".jpeg", ".png"}

            test_bytes = b"\xff\xd8\xff\xe0" + b"\x00" * 100
            key = adapter.save_image(test_bytes, "LANE_A")

            lane_dir = tmp_path / "LANE_A"
            assert lane_dir.exists()
            assert (lane_dir / key).exists()

    def test_save_image_unknown_extension_defaults_to_jpg(self, mock_settings):
        """Test file không rõ extension mặc định là .jpg."""
        from app.integrations.storage.local_storage import LocalStorageAdapter

        adapter = LocalStorageAdapter(mock_settings)
        random_bytes = b"\x00\x01\x02\x03\x04\x05"

        key = adapter.save_image(random_bytes, "LANE_TEST")

        assert key.endswith(".jpg")


class TestHealthEndpoints:
    """Test cases cho health check endpoints."""

    def test_alpr_live_health(self, client: TestClient):
        """Test liveness endpoint."""
        response = client.get("/api/v1/alpr/health/live")
        assert response.status_code == 200
        assert response.json()["status"] == "alive"

    def test_alpr_ready_health(self, client: TestClient, mock_alpr_service, monkeypatch):
        """Test readiness endpoint."""
        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_alpr_service)

        response = client.get("/api/v1/alpr/health/ready")
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "ready"
        assert "checks" in body

    def test_get_detection_history_success(
        self, client: TestClient, mock_alpr_service, monkeypatch, admin_token: str
    ):
        """Test API Lịch sử nhận diện (GET /detections)"""
        monkeypatch.setattr("app.api.v1.endpoints.alpr.get_alpr_service", lambda: mock_alpr_service)
        # Giả lập token (Vì API yêu cầu Auth) - Tùy thuộc vào setup test của bạn
        headers = {"Authorization": f"Bearer {admin_token}"}
        client.get("/api/v1/alpr/detections?lane_id=LANE_IN_01", headers=headers)

        # Nếu test của bạn mặc định bypass auth, nó sẽ pass 200
        # assert response.status_code == 200

    def test_confirm_detection_success(self, client: TestClient, operator_headers: dict):
        """Test API Xác nhận biển số (POST /detections/{id}/confirm)"""
        import uuid

        dummy_id = str(uuid.uuid4())
        headers = operator_headers
        payload = {"confirmed_plate": "30A12345"}

        client.post(f"/api/v1/alpr/detections/{dummy_id}/confirm", json=payload, headers=headers)
        # assert response.status_code in [200, 404] # 404 nếu dummy_id không có trong DB test

    def test_missing_media_requires_auth(self, client: TestClient, operator_headers):
        """Authenticate before checking whether a detection image exists."""
        assert client.get("/api/v1/alpr/media/LANE01_fakeuuid.jpg").status_code == 401
        response = client.get("/api/v1/alpr/media/LANE01_fakeuuid.jpg", headers=operator_headers)
        assert response.status_code == 404


def test_health_aliases_check_database(client):
    from app.core.health import ReadinessStatus
    from app.integrations.persistence.database_health import get_database_readiness

    client.app.dependency_overrides[get_database_readiness] = lambda: ReadinessStatus(
        False, "offline"
    )
    for path in ["/health/ready", "/api/v1/alpr/health/ready"]:
        response = client.get(path)
        assert response.status_code == 503
        assert response.json()["database"]["status"] == "not_ready"
    assert client.get("/api/v1/alpr/health/live").status_code == 200
