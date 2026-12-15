# Single-host staging and production preparation

This Compose profile is a starting point for one Linux host. Run staging and production with separate environment files, Compose project names, database/media volumes and frontend loopback ports. It does not provide TLS: configure a host reverse proxy with a valid certificate and forward HTTPS requests to `127.0.0.1:FRONTEND_PORT`. Do not open that port directly to the internet.

## Before rollout

1. Provide a host with enough disk for the roughly 3.4 GB backend image, PostgreSQL, model assets, media growth and backups. Size CPU and memory with a real inference benchmark; the repository's `docs/benchmark-stress-test.json` does not identify its mode or environment and is not capacity evidence.
2. Create a private environment file from `deployment/env.production.example`. Use a long, unique, URL-safe database password and JWT key. Set `DEPLOYMENT_NAME`, `COMPOSE_PROJECT_NAME`, `FRONTEND_PORT` and the public `CORS_ORIGINS` separately for each environment. Do not commit the private file.
3. Verify model checksums with `python backend/scripts/verify_model_bundle.py`. The backend warms up the real ALPR runtime before it becomes ready.
4. Configure DNS, TLS, a firewall that exposes only the HTTPS reverse proxy, off-host backup storage, disk alerts and log collection. PostgreSQL and backend API have no published ports in this profile.
5. For upgrades, take and verify a database plus media backup and rehearse restore in isolation using `docs/real-data-runbook.md`. Pass the deployed `db` and `backend` container names to `backend/scripts/data_backup.py` with `--db` and `--backend`; its defaults refer to the local project. This is essential because the database and image files are separate stores.

## Validate and start

From the repository root on the target host, substitute the path to the private environment file:

```sh
docker compose --env-file /secure/visionpark-production.env -f docker-compose.yml -f deployment/compose.production.yml config --quiet
docker compose --env-file /secure/visionpark-production.env -f docker-compose.yml -f deployment/compose.production.yml build backend frontend migrate
docker compose --env-file /secure/visionpark-production.env -f docker-compose.yml -f deployment/compose.production.yml up -d --wait --wait-timeout 300
docker compose --env-file /secure/visionpark-production.env -f docker-compose.yml -f deployment/compose.production.yml ps
docker compose --env-file /secure/visionpark-production.env -f docker-compose.yml -f deployment/compose.production.yml exec -T backend alembic current
```

On a new installation, create the first administrator interactively after migration:

```sh
docker compose --env-file /secure/visionpark-production.env -f docker-compose.yml -f deployment/compose.production.yml exec backend python -m app.database.create_users --username admin --display-name Administrator --role SYSTEM_ADMIN
```

Check `http://127.0.0.1:FRONTEND_PORT/health/ready` on the host and the public HTTPS URL through the reverse proxy. Confirm login, one real ALPR image, check-in, CASH checkout, media retrieval and a restore rehearsal in staging. Run `backend/scripts/release_gate.py` with independently labelled acceptance media before claiming recognition quality. Monitor p95/p99 latency, inference queue time, DB connections, disk use, HTTP errors and backup success.

## Current scaling boundary

The runtime uses one Uvicorn process. YOLO inference uses a process-local lock, so concurrent detection requests queue behind a single model instance. Adding Uvicorn workers duplicates the model in memory, increases PostgreSQL connection pools and splits fire debounce history across workers. Local media volumes also bind the deployment to one Docker host. Measure real model latency and memory at the target camera rate before increasing workers or replicas. Multi-host scaling needs shared media storage and a separate inference capacity plan.
