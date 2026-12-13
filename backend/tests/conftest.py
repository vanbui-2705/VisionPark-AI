import os
from collections.abc import Generator
from pathlib import Path
from typing import Annotated
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.database.session import database
from app.modules.auth.dependencies import require_roles
from app.modules.buildings.models import DEFAULT_BUILDING_ID
from app.modules.pricing.models import ParkingZone
from app.modules.users.models import User
from app.modules.users.schemas import RoleName

TEST_JWT_SECRET = "test-secret-key-with-at-least-thirty-two-characters"
BACKEND_ROOT = Path(__file__).resolve().parents[1]
AdminUser = Annotated[User, Depends(require_roles(RoleName.SYSTEM_ADMIN))]


@pytest.fixture(autouse=True)
def required_settings_environment(monkeypatch):
    """Tests supply their own required configuration without reading a developer's secrets."""
    monkeypatch.setenv("DATABASE_URL", "sqlite:///:memory:")
    monkeypatch.setenv("JWT_SECRET_KEY", TEST_JWT_SECRET)
    monkeypatch.setenv("ALPR_PROVIDER", "real")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def make_alembic_config(database_url: str) -> Config:
    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    config.attributes["database_url"] = database_url
    return config


@pytest.fixture(params=["sqlite"] + (["postgresql"] if os.getenv("TEST_POSTGRES_URL") else []))
def database_url(tmp_path: Path, request):
    if request.param == "sqlite":
        yield f"sqlite:///{(tmp_path / 'visionpark-test.db').as_posix()}"
        return
    # Always create our own database; never migrate/drop the supplied database.
    admin_url = make_url(os.environ["TEST_POSTGRES_URL"])
    name = "vp_test_" + uuid4().hex
    admin = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    try:
        yield admin_url.set(database=name).render_as_string(hide_password=False)
    finally:
        database.dispose()
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE "{name}"'))
        admin.dispose()


@pytest.fixture
def migrated_database_url(database_url: str) -> Generator[str, None, None]:
    command.upgrade(make_alembic_config(database_url), "head")
    yield database_url
    engine = create_engine(database_url)
    engine.dispose()


@pytest.fixture
def settings(migrated_database_url: str, tmp_path: Path) -> Settings:
    return Settings(
        environment="test",
        _env_file=None,
        local_storage_path=str(tmp_path / "media"),
        database_url=migrated_database_url,
        jwt_secret_key=TEST_JWT_SECRET,
        auto_seed=True,
        seed_admin_password="admin-test-password",
        seed_operator_password="operator-test-password",
        cors_origins="http://localhost:5173,http://127.0.0.1:5173",
    )


@pytest.fixture
def app(settings: Settings) -> FastAPI:
    from contextlib import asynccontextmanager

    from sqlalchemy import select

    from app.core.readiness import RuntimeALPRProbe
    from app.core.security import hash_password
    from app.database.seed import seed_database
    from app.main import create_app
    from app.modules.buildings.models import UserBuilding
    from app.modules.lanes.models import Lane
    from app.modules.users.models import Role
    from tests.alpr_double import FakeALPRRuntime

    test_app = create_app(settings)
    # Explicit M4 test double. Production without a pricing provider remains blocked.
    test_app.state.effective_pricing = lambda db, building_id, at: True
    test_app.state.alpr_runtime = FakeALPRRuntime()
    test_app.state.alpr_readiness_probe = RuntimeALPRProbe(
        test_app.state.alpr_runtime, provider="test", version="test"
    )
    original_lifespan = test_app.router.lifespan_context

    @asynccontextmanager
    async def test_lifespan(application):
        async with original_lifespan(application):
            with database.create_session() as session:
                seed_database(session, settings)
                role = session.scalar(select(Role).where(Role.name == "OPERATOR"))
                operator = User(
                    username="operator",
                    display_name="Test operator",
                    password_hash=hash_password("operator-test-password"),
                    role=role,
                    is_active=True,
                )
                session.add(operator)
                session.flush()
                session.add(UserBuilding(user_id=operator.id, building_id=DEFAULT_BUILDING_ID))
                from app.modules.buildings.models import Building, ParkingLot
                from app.modules.lot_settings.schemas import default_settings

                lot = session.scalar(
                    select(ParkingLot).where(ParkingLot.building_id == DEFAULT_BUILDING_ID)
                )
                config = default_settings(session.get(Building, DEFAULT_BUILDING_ID))
                config.ai.plate_confidence = 0.85
                for capacity in config.capacities.values():
                    capacity.physical_capacity = 100
                    capacity.safe_capacity = 100
                lot.settings = config.model_dump(mode="json")
                session.add_all(
                    [
                        Lane(
                            name="LANE_IN_01", direction="IN", video_source="test", is_active=True
                        ),
                        Lane(
                            name="LANE_OUT_01", direction="OUT", video_source="test", is_active=True
                        ),
                    ]
                )
                session.commit()
            yield

    test_app.router.lifespan_context = test_lifespan

    @test_app.get("/api/v1/test/admin-only")
    def admin_only(_: AdminUser) -> dict[str, bool]:
        return {"allowed": True}

    return test_app


@pytest.fixture
def client(app: FastAPI) -> Generator[TestClient, None, None]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def db_session(client: TestClient) -> Generator[Session, None, None]:
    del client  # Ensure the application lifespan has configured the database.
    session = database.create_session()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def parking_zone(db_session: Session) -> ParkingZone:
    zone = ParkingZone(building_id=DEFAULT_BUILDING_ID, code="TEST-ZONE", name="Test zone")
    db_session.add(zone)
    db_session.commit()
    return zone


def login(client: TestClient, username: str, password: str) -> dict[str, object]:
    response = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def operator_headers(client: TestClient) -> dict[str, str]:
    token = login(client, "operator", "operator-test-password")["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def admin_token(client: TestClient) -> str:
    token = login(client, "admin", "admin-test-password")["access_token"]
    return str(token)


@pytest.fixture
def default_building_admin_headers(client: TestClient, db_session: Session) -> dict[str, str]:
    from sqlalchemy import select

    from app.core.security import hash_password
    from app.modules.buildings.models import DEFAULT_BUILDING_ID, UserBuilding
    from app.modules.users.models import Role

    password = "building-admin-test-password"
    user = User(
        username="default-building-admin",
        display_name="Default Building Admin",
        role=db_session.scalar(select(Role).where(Role.name == RoleName.BUILDING_ADMIN)),
        password_hash=hash_password(password),
    )
    db_session.add(user)
    db_session.flush()
    db_session.add(UserBuilding(user_id=user.id, building_id=DEFAULT_BUILDING_ID))
    db_session.commit()
    return {"Authorization": f"Bearer {login(client, user.username, password)['access_token']}"}
