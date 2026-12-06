# OkGhumo Security Hardening Report

## 1. Executive Summary
This report documents the production security hardening and environment isolation work completed for OkGhumo (`okghumo-gemini`). The application now enforces fail-closed security validation at startup when `APP_ENV=production` or `APP_MODE=LIVE`, removes hardcoded operator credentials from the frontend bundle, isolates demo/simulation capabilities from production databases, and restricts demo resets to operator-scoped records.

---

## 2. Critical Security Remediation

### 2.1 Fail-Closed Production Startup Validation
- **File:** `backend/app/core/config.py` (`Settings.is_production`, `validate_production_security`) and `backend/app/main.py` (`create_app`).
- **Behavior:** When `APP_ENV=production` or `APP_MODE=LIVE`:
  - Rejects default/placeholder or short (`<16` char) secrets for `JWT_SECRET`, `INTERNAL_API_KEY`, `BOLNA_WEBHOOK_SECRET`, `WHATSAPP_VERIFY_TOKEN`, and `WHATSAPP_WEBHOOK_SECRET`.
  - Rejects default operator credentials (`OWNER_USERNAME=owner` / `OWNER_PASSWORD=okghumo-demo-pass` or weak passwords).
  - Rejects secret reuse across `JWT_SECRET`, `INTERNAL_API_KEY`, `BOLNA_WEBHOOK_SECRET`, and `WHATSAPP_WEBHOOK_SECRET`.
  - Rejects wildcard CORS (`*` in `CORS_ORIGINS`).
  - Raises `RuntimeError` immediately during `create_app()`, preventing insecure production boot.

### 2.2 Removal of Hardcoded Frontend Credentials
- **File:** `frontend/src/components/CommandCenter.tsx`
- **Fix:** Removed prefilled `'owner'` and `'okghumo-demo-pass'` state defaults; login form now initializes with empty strings (`useState('')`) so no operator credentials are shipped in client JS bundles.
- **Verification:** Production frontend build (`frontend/dist/`) scanned for secret/credential patterns (`okghumo-demo-pass`, `change-me-jwt`, `change-me-internal`, `AIzaSy`, `BOLNA_API_KEY`) — **0 matches** (`CLEAN_ZERO_MATCHES`).

### 2.3 Health Endpoint Error Hygiene & Auth Controls
- **File:** `backend/app/api/health.py`
- **Fix:** `/api/health/ready` returns a sanitized `"Database connection unavailable"` error string instead of exposing raw `mongo.last_error` connection details.
- **File:** `backend/app/core/security.py` & `backend/app/api/auth.py`
- **Verified Controls:** Constant-time login comparison (`secrets.compare_digest`), operator-scoped HS256 JWT validation, expiration enforcement, and cross-operator rejection.

---

## 3. Production vs. Demo Environment Separation

### 3.1 Demo Endpoint & Auto-Seed Guards
- **File:** `backend/app/api/demo.py`
  - Added `_assert_demo_allowed()` on `/api/demo/reset` and `/api/demo/weather`.
  - Returns HTTP `403` when `settings.is_production` is true, when `ALLOW_DEMO_RESET=false`, or when `DEMO_MONGO_URI`/`DEMO_MONGO_DB_NAME` points to the primary database.
  - Logs `DEMO_RESET` and `DEMO_WEATHER_SIMULATION` events to `db.owner_actions`.
- **File:** `backend/app/main.py`
  - `lifespan()` skips automatic demo seeding when `settings.is_production` is true.

### 3.2 Operator-Scoped Demo Reset
- **File:** `backend/app/services/seed_service.py`
  - Raises `RuntimeError` if called in production.
  - Scopes all collection deletions to `{"operator_id": op_id}` so a demo reset for one operator cannot wipe another tenant's records.
- **File:** `backend/app/services/voice_service.py`
  - Added `operator_id` to `db.voice_events` queries and inserts so voice webhook idempotency records are tenant-isolated.

---

## 4. Deployment & Secret Rotation Guidance
- Updated `backend/.env.example` and `DEPLOYMENT.md` to document `APP_ENV=production`, `APP_MODE=LIVE`, `ALLOW_DEMO_RESET=false`, `DEMO_MONGO_URI`, `DEMO_MONGO_DB_NAME`, and unique secret generation.
- **Important Operational Note:** Code changes cannot rotate secrets already configured in external hosting dashboards (Railway, Vercel, MongoDB Atlas). Operators must rotate `JWT_SECRET`, `INTERNAL_API_KEY`, `BOLNA_WEBHOOK_SECRET`, `WHATSAPP_WEBHOOK_SECRET`, `OWNER_PASSWORD`, and any API keys directly in their deployment environment before going live.
