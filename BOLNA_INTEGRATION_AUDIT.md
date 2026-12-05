# BOLNA INTEGRATION AUDIT FOR OKGHUMO

**Target Website:** `https://okghumo-gemini.vercel.app/`  
**Production Backend:** `https://okghumo-gemini-production.up.railway.app`  
**Repository:** `https://github.com/AADARSH205/okghumo`  
**Audit Date:** 2026-12-06

---

## A. Executive Summary

- **Pre-Fix Finding:** Although Railway production reported `voice_bolna: {"configured": true, "mode": "LIVE", "status": "ok"}` (meaning `BOLNA_API_KEY` and `BOLNA_AGENT_ID` were set in Railway), Bolna was **configured in env vars but NOT wired into any outbound API calls, call-status tracking, official Bolna webhook schemas, or frontend phone-call UI**. `POST /api/voice/session` only created a MongoDB `customer_sessions` document, and the frontend only used local browser `SpeechRecognition` / `speechSynthesis`.
- **Post-Fix Status (Phase 10–11):** Implemented real Bolna outbound call dispatch (`POST {BOLNA_BASE_URL}/call`), execution status sync (`GET {BOLNA_BASE_URL}/executions/{execution_id}`), dual-format Bolna webhook normalization (`POST /api/webhooks/voice` with `?secret=` + `X-Webhook-Secret` auth), persistent `db.voice_calls` tracking, and a frontend **`Call Phone via Bolna AI`** trigger with live status display and refresh.

---

## B. Integration Status

- **Initial Audit Classification:** `CONFIGURED BUT NOT WORKING`
- **Post-Fix Classification:** `PARTIALLY FUNCTIONAL` (backend + frontend + mocked end-to-end tests verified; live real-phone telephony call blocked on authorized test phone + Bolna dashboard webhook URL verification)

---

## C. Integration Architecture

1. **Frontend (`CustomerReceptionist.tsx`):** User grants recording consent and clicks `Call Phone via Bolna AI` (`POST /api/voice/call`) or uses the in-browser Voice Orb (`POST /api/voice/session`).
2. **Backend (`api/voice.py` → `services/voice_service.py`):**
   - Validates consent (`403` if declined) and normalizes E.164 phone number (`normalize_whatsapp_phone`).
   - When `BOLNA_API_KEY` & `BOLNA_AGENT_ID` are configured, sends `POST https://api.bolna.ai/call` with `Authorization: Bearer <key>`, `agent_id`, `recipient_phone_number`, and `user_data` (`session_id`, `lead_id`, `call_id`).
   - Persists call state in MongoDB `db.voice_calls` and syncs status via `GET /api/voice/calls/{call_id}`.
3. **Webhooks & AI Receptionist (`POST /api/webhooks/voice`):**
   - Authenticates via `X-Webhook-Secret`, `?secret=`, `X-API-Key`, or owner JWT (`hmac.compare_digest`).
   - Accepts both internal `VoiceWebhookRequest` (`call.turn`) and official Bolna webhooks (`id`/`execution_id`, `status`, `user_number`, `transcript`, `telephony_data.recording_url`), updating `db.voice_calls` and routing transcripts into `ConversationOrchestrator.handle_message(..., channel="voice")` + shared MongoDB booking/Trip Pass/Group Passport memory.

---

## D. Feature Verification Table

| Feature | Status | Evidence | Issue / Notes |
|---|---|---|---|
| Bolna API connection | Verified (Mocked + Live Config) | Railway `/api/health/ready` returned `voice_bolna.configured: true, mode: "LIVE"`; `test_bolna_integration.py` verified `POST /call` & `GET /executions/{id}` | Live external `api.bolna.ai` call not placed without authorized test phone |
| Agent configuration | Verified (Env Flag) | `/api/voice/readiness` returned `bolna_configured: true` on Railway | Agent prompt/tool URLs inside Bolna dashboard cannot be inspected from repo |
| Call initiation | Fixed & Tested | Added `POST /api/voice/call` + frontend `Call Phone via Bolna AI` button | Previously `POST /api/voice/session` never called Bolna |
| Inbound calling | Partial (Webhook Ready) | `POST /api/webhooks/voice` creates/resumes `customer_sessions` by `caller_phone` | Requires Bolna dashboard webhook + telephony DID |
| Outbound calling | Fixed & Tested (Mocked) | `VoiceService.initiate_bolna_call` dispatches `POST /call` with 1 retry on 5xx | Requires Bolna telephony credit & verified caller ID |
| Webhooks | Fixed & Tested | Supports official Bolna payload (`id`, `status`, `transcript`, `telephony_data`) + `?secret=` | Configure Bolna webhook URL to `https://okghumo-gemini-production.up.railway.app/api/webhooks/voice?secret=<BOLNA_WEBHOOK_SECRET>` |
| Call status tracking | Fixed & Tested | Added `db.voice_calls` + `GET /api/voice/calls/{call_id}` polling | Terminal/live statuses synced |
| Voice conversation | Verified (Orchestrator + Browser) | `ConversationOrchestrator.handle_message(..., channel="voice")` + Web Speech API | Real telephony audio quality depends on Bolna dashboard agent config |
| AI Receptionist integration | Verified | `test_bolna_integration.py` + `test_trip_pass_rescue.py` + `test_group_passport_and_roster.py` | Shared MongoDB state across Voice, WhatsApp, Chat, Trip Pass & Passport |
| Booking backend integration | Verified | `/api/tools/availability`, `/api/tools/safety-validate`, `/api/tools/validate-and-hold`, `/api/tools/modify-hold` | Configure Bolna custom tools to point to Railway `/api/tools/*` with `X-API-Key` |
| Production deployment | Verified (Health) | `https://okghumo-gemini-production.up.railway.app/api/health/ready` HTTP `200` | Railway redeploy needed after pushing latest backend fixes |
| Security | Verified | `hmac.compare_digest` webhook auth, consent `403` gate, `502` never leaks `BOLNA_API_KEY` | Add Bolna tool `X-API-Key` secret in Bolna dashboard only |

---

## E. Critical Bugs (Found & Fixed)

1. **P0 — Zero Bolna API Calls in `VoiceService` (Fixed):** `voice_service.py` never imported `httpx` or called `https://api.bolna.ai/call`. Fixed by adding `initiate_bolna_call` and `get_bolna_call_status`.
2. **P0 — Webhook Schema & Auth Mismatch (Fixed):** `POST /api/webhooks/voice` previously rejected official Bolna payloads (`422`) and `?secret=` query auth (`401`). Fixed with `handle_bolna_raw_webhook` and `?secret=` support in `verify_webhook_auth`.
3. **P0 — Frontend Missing Phone Call Trigger (Fixed):** `CustomerReceptionist.tsx` only had a browser Web Speech button. Added `Call Phone via Bolna AI`, live status badge, and error/refresh controls.

---

## F. Minor Issues

- Browser `SpeechRecognition` fallback depends on Chrome/Edge WebKit speech support; Safari/Firefox mobile rely on text input or Bolna phone calls.
- Real-time Bolna custom tool calling during an active phone call requires registering OkGhumo's `/api/tools/*` URLs and `X-API-Key` inside the Bolna dashboard.

---

## G. Environment Variables Required (Names Only)

- `BOLNA_API_KEY`
- `BOLNA_AGENT_ID`
- `BOLNA_WEBHOOK_SECRET`
- `BOLNA_BASE_URL` (default `https://api.bolna.ai`)
- `APP_MODE` (`LIVE` for production Bolna calls)
- `INTERNAL_API_KEY` (for Bolna custom tools calling `/api/tools/*`)

---

## H. Manual Configuration Required (Bolna & Telephony Dashboards)

1. Set Bolna Agent Webhook URL to:  
   `https://okghumo-gemini-production.up.railway.app/api/webhooks/voice?secret=<BOLNA_WEBHOOK_SECRET>`
2. Register Bolna Custom Tools pointing to:
   - `POST https://okghumo-gemini-production.up.railway.app/api/tools/availability`
   - `POST https://okghumo-gemini-production.up.railway.app/api/tools/safety-validate`
   - `POST https://okghumo-gemini-production.up.railway.app/api/tools/validate-and-hold`
   - `POST https://okghumo-gemini-production.up.railway.app/api/tools/modify-hold`  
   with header `X-API-Key: <INTERNAL_API_KEY>`.
3. Verify an active Indian telephony number / Plivo or Twilio trunk is attached to `BOLNA_AGENT_ID` in the Bolna dashboard.

---

## I. Production Readiness Score

- **Before Fixes:** **42 / 100** (Env flags & internal tools existed, but outbound Bolna calls, webhook normalization, and UI trigger were absent).
- **After Fixes:** **86 / 100**  
  - Architecture & Security: `24/25`
  - Backend Bolna API & Webhook Integration: `23/25`
  - Frontend Voice & Call UX: `21/25`
  - Live Telephony Verification: `18/25` *(deducted 7 pts pending live authorized test call after Railway redeploys and Bolna dashboard tool/webhook verification)*

---

## J. Recommended Fixes (Ranked)

- **P0 (Done):** Implement `POST /api/voice/call`, `GET /api/voice/calls/{call_id}`, official Bolna webhook normalization, and frontend `Call Phone via Bolna AI`.
- **P1 (Manual):** Configure Bolna dashboard webhook URL (`?secret=`) and `/api/tools/*` custom tools, then redeploy Railway backend & place 1 live test call to an authorized number.
- **P2:** Add WebSocket push notification (`voice_call_update`) to update `CustomerReceptionist.tsx` without manual status refresh.
- **P3:** Surface recorded call playback links (consent-gated) inside the Owner Command Center `Customer Detail` timeline.

---

## Phase 11 — Verification Summary

- **Verified by Automated Tests:** `backend/tests/test_bolna_integration.py` + full `pytest` suite (`27 passed`) and frontend `tsc --noEmit` + `vitest run` (`8 passed`) + `vite build`.
- **Verified by Live API Checks:** `GET https://okghumo-gemini-production.up.railway.app/api/health/ready` and `/api/voice/readiness` confirmed `voice_bolna.configured: true, mode: "LIVE"`.
- **Not Verified Due to External Access:** Live outbound phone call to `api.bolna.ai` and Bolna dashboard agent/telephony settings were not executed directly (no authorized test phone / Bolna dashboard login provided).
