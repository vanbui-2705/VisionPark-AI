# Backend production readiness review — 2026-12-13

## Assessment

The backend implements the main login, parking, payment and ALPR upload workflows and has migration and integration tests. It is suitable for a staging rollout. Production capacity and recovery are **not yet proven**.

## Findings

| Priority | Finding and evidence | Action |
| --- | --- | --- |
| Fixed | ALPR and fire upload endpoints read the entire request body before enforcing the size limit (`backend/app/api/v1/endpoints/alpr.py`). This could exhaust RAM under concurrent oversized uploads. | Both now read at most `UPLOAD_MAX_BYTES + 1` and reject larger bodies. |
| Fixed | The fire endpoint let a request enable one-frame demo debounce in any environment and accepted an arbitrary building label. | Demo mode is rejected in production; building-scoped users cannot assign a different building. |
| Fixed | Fire debounce history used camera ID alone; the same camera ID in two buildings could combine frames (`backend/app/alpr/fire_provider.py`). | History is now keyed by building and camera. |
| Fixed | Production settings accepted debug, automatic seed, SQLite and wildcard CORS. | Startup validation now rejects those settings. |
| High | The current performance JSON lacks run mode, target environment, commit and real model measurements (`docs/benchmark-stress-test.json`; see `docs/system-assessment-2026-11-05.md`). | Run a live benchmark against isolated staging with actual ALPR media and expected peak camera/operator load. Capture p95/p99, throughput, memory, DB connections and failures. |
| High | Model file checksum/readiness is not a recognition-quality result. Earlier assessment recorded an ALPR quality gate failure, and the current model still needs an independently labelled run. | Keep manual plate confirmation and pass `release_gate.py` with target-site media before unattended use. |
| High | Barrier events currently report a simulated action, and the application runs in file-upload mode rather than ingesting live camera/RTSP feeds (`README.md`, `backend/app/modules/checkout/service.py`). | Treat physical gate operation as a separate device integration and acceptance gate. |
| High | One Uvicorn process serves API and real inference; YOLO uses a process-local lock (`backend/Dockerfile`, `backend/app/alpr/pt_provider.py`). | Size the host from live results. Extra workers duplicate model memory. Separate inference capacity if the required throughput exceeds one process. |
| High | Database and image files are separate stores; backup is manual and no scheduled off-host backup/restore check exists (`backend/scripts/data_backup.py`, `docs/real-data-runbook.md`). | Establish scheduled off-host backup, retention, alerts and a restore rehearsal before live data. |
| Medium | Media uses a local Docker volume (`docker-compose.yml`). | Keep one host initially; shared media storage is required before multi-host replicas. |
| Medium | Readiness checks PostgreSQL and ALPR only (`backend/app/api/endpoints/health.py`). | Monitor media volume capacity, filesystem errors and backup success separately. |
| Medium | Production edge controls and TLS are infrastructure-dependent. | Configure HTTPS reverse proxy, firewall, rate limits for login/uploads and request body limits; only expose the frontend proxy. |

## Prepared in this change

- `deployment/compose.production.yml` removes database/API host ports, binds the frontend to loopback, uses deployment-specific volumes, disables seed/registration and requires real ALPR readiness.
- `deployment/env.production.example` and `deployment/PRODUCTION.md` provide separate staging/production settings and rollout steps.
- Model bundle verification passes all five detector/OCR checksums. Compose configuration validates with temporary non-production secret values; the example file leaves secrets blank so it cannot start unchanged.

This review does not establish a maximum supported camera count or guarantee ALPR quality. Those require a target-host load test and independently labelled acceptance media.
