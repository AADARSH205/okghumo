# OkGhumo — API Guide

All endpoints are served under `/api` on `http://127.0.0.1:8000` (or your Railway deployment URL).

## Health & Auth

- `GET /api/health/ready` — Public readiness check (DB replica set, `APP_MODE`, Vapi, WhatsApp, LLM status).
- `POST /api/auth/login` — Body: `{"username", "password"}` → `{"access_token", "owner_username", "operator_id"}` (200) or 401.
- `GET /api/auth/me` — Owner Bearer required → `{"username", "role", "operator_id"}`.

## Public Departures

- `GET /api/departures` — Returns slot IDs, available seats, capacity, price per person, and whether each slot can accept a booking for the configured operator. Confirm availability at hold time.

## Customer Conversations, Streaming & Voice

- `POST /api/conversations` — Body: `{"phone", "name", "channel"}` → `{session_id, session_token, lead_id}`.
- `POST /api/conversations/{session_id}/messages` — Header: `X-Session-Token`; Body: `{"text"}` → `{reply, tools_used, action_result, claim_recorded}` (401/403 on missing/mismatched token).
- `POST /api/conversations/{session_id}/messages/stream` — Header: `X-Session-Token`; SSE `text/event-stream` yielding progressive `chunk` frames and final `done` metadata.
- `GET /api/conversations/{session_id}/timeline` — Header: `X-Session-Token` → `{events}`.
- `GET /api/voice/readiness` reports Vapi configuration and the support widget's optional speech capabilities.
- `POST /api/voice/vapi/session` accepts `phone`, `name`, `consent_given` and `consent_lang`. Requires consent and an explicit trusted browser origin. Returns the app session, short-lived Vapi public JWT, assistant ID, and per-call variables.
- `GET /api/voice/vapi/session/{session_id}` requires `X-Session-Token` and returns the caller's call status, timestamps, end reason, transcript and spoken-turn history when available.
- `POST /api/webhooks/vapi/browser` authenticates the raw body using `x-signature` and `x-timestamp`. Accepts `status-update`, `tool-calls` and `end-of-call-report`. The `ask_okghumo` function routes through the shared customer orchestrator. Tool result replay uses the Vapi tool call ID and the bound OkGhumo session.

## AI Concierge Support Chat & WebSockets

- `POST /api/support_chat` — Initializes or resumes a persistent 1-per-user widget chat session (`{id, chat_token, messages}`).
- `GET /api/support_chat/{chat_id}` — Header: `X-Chat-Token` → returns chat state and message history.
- `POST /api/support_chat/{chat_id}/messages` — Header: `X-Chat-Token`; sends message and persists AI Concierge reply.
- `POST /api/support_chat/{chat_id}/messages/stream` — Header: `X-Chat-Token`; SSE `text/event-stream` persisting user & assistant messages.
- `PATCH /api/support_chat/{chat_id}/mark_read` — Header: `X-Chat-Token`; marks staff/assistant messages read.
- `WS /api/ws/dashboard` — Live owner Command Center activity pings.
- `WS /api/ws/support/{chat_id}` — Real-time support chat updates with `okghumo-chat` and the chat token as WebSocket subprotocols.

## WhatsApp Business Channel & Webhooks

- `GET /api/whatsapp/readiness` — Returns `mode`, `provider` (`META` | `TWILIO` | `SIMULATED`), `business_number`, `wa_me_base`.
- `POST /api/whatsapp/inbound` — Routes inbound WhatsApp messages idempotently through the shared AI Receptionist orchestrator.
- `GET /api/webhooks/whatsapp` — Meta WhatsApp Cloud API verification challenge.
- `POST /api/webhooks/whatsapp` — Meta WhatsApp Cloud API signed webhook (`X-Hub-Signature-256` or `X-Webhook-Secret`).
- `POST /api/webhooks/whatsapp/twilio` — Twilio WhatsApp webhook returning TwiML XML.
- `POST /api/whatsapp/send` — Owner Bearer required; DNC-safe outbound WhatsApp follow-up.

## Authoritative Tools & MCP (`X-API-Key` or Owner Bearer)

- `POST /api/tools/availability` — Authoritative slot availability after sweeping expired holds.
- `POST /api/tools/safety-validate` — Evaluates age/weight/medical rules (`ALLOWED` | `BLOCKED` | `REVIEW`).
- `POST /api/tools/validate-and-hold` — Safety check + MongoDB transaction hold creation (idempotent on `call_id` + `request_key`).
- `POST /api/tools/modify-hold` — Transactional group resize (preserves original hold if capacity insufficient).
- `POST /api/tools/holds/{hold_id}/confirm` — Converts `ACTIVE` hold to `CONFIRMED` booking.
- `POST /api/tools/holds/{hold_id}/cancel` — Releases `ACTIVE` hold seats back to `available`.
- `POST /api/mcp` — JSON-RPC MCP tool server endpoint for external agent integrations.

## Owner Command Center, Rescue, Promises & Passport (Owner Bearer Required)

- `GET /api/dashboard/state` — Returns `operator`, 7 `metrics`, `slots`, `triage_items`, `knowledge_gaps`, `approved_faqs`, `claim_evidence`, `recent_owner_actions`.
- `GET /api/dashboard/customers/{lead_id}` — Returns customer detail, screenings, holds, bookings, and timeline.
- `GET /api/dashboard/export-csv` — Downloads daily triage & operations handover report (`text/csv`).
- `POST /api/demo/reset` — Deterministically resets and re-seeds Saturday demo fixtures.
- `POST /api/demo/weather` — Toggles `river_status` (`OPEN` | `WARNING_HOLD` | `MONSOON_CLOSED`).
- `POST /api/triage/{triage_id}/assign` | `resolve` | `outbound-outcome` — Triage workflow & `SIMULATED` outbound outcomes (DNC-enforced).
- `POST /api/knowledge-gaps/{gap_id}/approve` — Approves draft answer into persistent `operator_faqs`.
- `GET /api/claims/verify` — Verifies assistant claims against immutable `evidence_snapshot` records.
- `POST /api/reschedules/preview` | `/{job_id}/execute` | `/{job_id}/stop` — Dry-run batch cancellation, versioned execution, and stop-between-transactions.
- `GET /api/promises/board`, `POST /api/promises/{promise_id}/complete`, `POST /api/holds/{hold_id}/confirm` | `release`, `POST /api/safety-alarms/{screening_id}/action`, `POST /api/rules/teach` — Promises board & quick owner rules.
- `GET /api/rescue/ledger`, `POST /api/rescue/cancel-batch`, `POST /api/rescue/cases/{rescue_id}/resend` | `manual-rebook` | `complete-callback` | `call`, plus `/api/trip-pass/{pass_token}` — Cancellation rescue & self-service trip pass.
- `GET /api/group-passport/{passport_token}`, `GET /api/roster`, `POST /api/roster/{participant_id}/check-in` | `clear-review` — Group participant passport & morning check-in roster.
