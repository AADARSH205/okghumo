# OkGhumo — API Guide

All endpoints are served under `/api` on `http://127.0.0.1:8000`.

## Health & Auth

- `GET /api/health/ready` — Public readiness check (DB replica set, `APP_MODE`, Bolna, LLM status).
- `POST /api/auth/login` — Body: `{"username", "password"}` → `{"access_token", "owner_username", "operator_id"}` (200) or 401.
- `GET /api/auth/me` — Owner Bearer required → `{"username", "role", "operator_id"}`.

## Customer Conversations & Voice

- `POST /api/conversations` — Body: `{"phone", "name", "channel"}` → `{session_id, session_token, lead_id}`.
- `POST /api/conversations/{session_id}/messages` — Header: `X-Session-Token`; Body: `{"text"}` → `{reply, tools_used, action_result, claim_recorded}` (401/403 on missing/mismatched token).
- `GET /api/conversations/{session_id}/timeline` — Header: `X-Session-Token` → `{events}`.
- `GET /api/voice/readiness` — Returns `mode` (`LIVE` | `SIMULATED` | `NOT_CONFIGURED`), `consent_prompts` (`hinglish`, `english`).
- `POST /api/voice/session` — Body: `{"phone", "name", "consent_given", "consent_lang"}` → 200 or 403 if `consent_given=false`.
- `POST /api/webhooks/voice` — Header: `X-Webhook-Secret` / `X-API-Key` / Bearer; idempotent on `(call_id, event_id)`, routes `call.turn` through shared orchestrator.

## Authoritative Tools (`X-API-Key` or Owner Bearer)

- `POST /api/tools/availability` — Authoritative slot availability after sweeping expired holds.
- `POST /api/tools/safety-validate` — Evaluates age/weight/medical rules (`ALLOWED` | `BLOCKED` | `REVIEW`).
- `POST /api/tools/validate-and-hold` — Safety check + MongoDB transaction hold creation (idempotent on `call_id` + `request_key`).
- `POST /api/tools/modify-hold` — Transactional group resize (preserves original hold if capacity insufficient).
- `POST /api/tools/holds/{hold_id}/confirm` — Converts `ACTIVE` hold to `CONFIRMED` booking.
- `POST /api/tools/holds/{hold_id}/cancel` — Releases `ACTIVE` hold seats back to `available`.

## Owner Command Center (Owner Bearer Required)

- `GET /api/dashboard/state` — Returns `operator`, 7 `metrics`, `slots`, `triage_items`, `knowledge_gaps`, `approved_faqs`, `claim_evidence`, `recent_owner_actions`.
- `GET /api/dashboard/customers/{lead_id}` — Returns full customer detail, screenings, holds, bookings, and timeline.
- `POST /api/demo/reset` — Deterministically resets and re-seeds Saturday demo fixtures.
- `POST /api/triage/{triage_id}/assign` — Assigns triage item and logs `OwnerAction`.
- `POST /api/triage/{triage_id}/resolve` — Resolves triage item and logs `OwnerAction`.
- `POST /api/triage/{triage_id}/outbound-outcome` — Records `SIMULATED` outcome (`REACHED` | `NO_ANSWER` | `FOLLOW_UP_REQUIRED`); returns 400 if customer has `do_not_call=true`.
- `POST /api/knowledge-gaps/{gap_id}/approve` — Approves draft answer into persistent `operator_faqs`.
- `GET /api/claims/verify` — Verifies assistant claims against immutable `evidence_snapshot` records.
- `POST /api/reschedules/preview` — Dry-run batch cancellation plan with `preview_version` & `exact_confirmation_phrase`.
- `POST /api/reschedules/{job_id}/execute` — Executes whole-group moves transactionally; marks unmovable groups `NEEDS_OWNER_CALL`.
- `POST /api/reschedules/{job_id}/stop` — Halts batch execution cleanly between group transactions.
