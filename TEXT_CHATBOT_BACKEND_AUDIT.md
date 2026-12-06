# OkGhumo Text Chatbot Backend Audit & Production Hardening Report

## 1. Executive Summary
A comprehensive backend audit, root-cause debugging, security hardening, and regression-testing pass was executed exclusively on **OkGhumo's text-based AI chatbot** (`conversations.py`, `support_chat.py`, `receptionist.py`, `agent.py`, `tools.py`, `guardrails.py`, `triage_service.py`, `schemas.py`, and `main.py`). **Voice-specific functionality was neither tested nor modified.**

All **8 discovered issues** (including a MongoDB regex-injection crash on special characters like `?`, whitespace-only message bypasses, unthrottled session-creation endpoints, missing SSE anti-buffering headers, unsafe LLM tool-argument integer parsing, and unguarded tool exceptions) were permanently fixed and verified with automated tests (**49/49 text-chatbot tests passing**).

---

## 2. Existing Backend Architecture (Text Chatbot Lifecycle)
1. **API Layer**:
   - `POST /api/conversations`, `POST /api/conversations/{session_id}/messages`, `POST /api/conversations/{session_id}/messages/stream`, `GET /api/conversations/{session_id}/timeline` (`backend/app/api/conversations.py`)
   - `POST /api/support_chat`, `GET /api/support_chat/{chat_id}`, `POST /api/support_chat/{chat_id}/messages`, `POST /api/support_chat/{chat_id}/messages/stream` (`backend/app/api/support_chat.py`)
2. **Validation & Auth**: Pydantic v2 schemas (`backend/app/models/schemas.py`), session/chat token HMAC verification (`session_service.py`, `support_chat_service.py`), sliding-window rate limiting (`core/rate_limit.py`, `orchestrator/guardrails.py`).
3. **Orchestration & AI**: `ConversationOrchestrator` (`receptionist.py`) → `run_agentic_turn` (`agent.py`, Gemini `v1beta` with `total_budget_s=4.6`, 429 cooldown, Groq fallback, and deterministic fallback) → `AgentToolExecutor` (`tools.py`).
4. **Persistence**: MongoDB Motor async driver (`db.customer_sessions`, `db.leads`, `db.interactions`, `db.enquiries`, `db.holds`, `db.bookings`, `db.knowledge_gaps`, `db.support_chats`, `db.support_messages`).

---

## 3. Total Issues Discovered & Fixed
- **Total Discovered**: 8
- **Total Fixed**: 8

| Severity | Count | Summary |
|---|---:|---|
| **P0** | 0 | No plaintext secret exposure or cross-tenant IDOR found in text endpoints |
| **P1** | 3 | MongoDB `$regex` injection crash (`OperationFailure` 500 on `?`); whitespace-only message validation bypass; unthrottled `/api/conversations` & `/api/support_chat` + widget stream rate-limit gap |
| **P2** | 4 | Missing SSE `Cache-Control`/`X-Accel-Buffering` headers; unguarded `int()` cast on LLM tool args; unguarded `executor.execute()` in `run_agentic_turn`; missing `CancelledError` handling in `stream_message` |
| **P3** | 1 | Expanded prompt-injection / secret-exfiltration patterns + updated stale `"Saturday Command Center"` handoff text to `"Owner Console"` |

---

## 4. Root Cause & Fix Details

1. **[P1] MongoDB Regex Injection Crash in Knowledge-Gap Logging**
   - **File**: `backend/app/services/triage_service.py:111`
   - **Root Cause**: `norm_q[:40]` was interpolated raw into `{"$regex": f"^{norm_q[:40]}", "$options": "i"}`. Special regex metacharacters (`?`, `*`, `(`, `[`) raised `pymongo.errors.OperationFailure (code 51091)` and returned HTTP 500.
   - **Fix**: Escaped input with `re.escape(norm_q[:40])`.
   - **Verification**: `test_text_chatbot_extreme_inputs_and_sse_headers` (`"?"`, `'{"$ne": null}'`, `<script>`, Devanagari, Arabic).

2. **[P1] Whitespace-Only Messages & Unbounded `request_key`**
   - **File**: `backend/app/models/schemas.py:405-417`
   - **Root Cause**: `ConversationMessageRequest` and `ChatMessageRequest` enforced `min_length=1` without stripping whitespace, allowing `"   "` to trigger full orchestration.
   - **Fix**: Added `@field_validator("text", mode="before")` to strip and reject blank strings (HTTP 422), and bounded `request_key` to `max_length=120`.
   - **Verification**: `test_text_chatbot_extreme_inputs_and_sse_headers`.

3. **[P1] Session-Creation & Support-Stream Rate-Limit Gaps**
   - **Files**: `backend/app/main.py:31-40`, `backend/app/api/support_chat.py:137-143`
   - **Root Cause**: `/api/conversations` and `/api/support_chat` lacked IP rate limits in `RATE_LIMITS`, and `stream_support_message` skipped `check_rate_limit` when `ai_autopilot` was paused.
   - **Fix**: Added `(120, 60)` per-IP rate limits to `/api/conversations` and `/api/support_chat`, and enforced `check_rate_limit(chat["session_id"])` for human-handoff and paused-autopilot turns without double-counting AI turns.
   - **Verification**: `test_support_chat_rate_limit_and_stream_error_isolation`.

4. **[P2] Missing SSE Anti-Buffering Headers & Disconnect Handling**
   - **Files**: `backend/app/api/conversations.py:51-62`, `backend/app/api/support_chat.py:225-229`, `backend/app/orchestrator/receptionist.py:1148-1151`
   - **Root Cause**: `StreamingResponse` omitted `Cache-Control: no-cache` and `X-Accel-Buffering: no`; `stream_message` did not catch `asyncio.CancelledError` separately from 500 errors.
   - **Fix**: Added anti-buffering headers to both SSE endpoints and explicit `asyncio.CancelledError` logging/re-raise.
   - **Verification**: Verified in `test_text_chatbot_extreme_inputs_and_sse_headers` and `test_support_chat_rate_limit_and_stream_error_isolation`.

5. **[P2] Unsafe Tool-Argument Parsing & Unguarded `executor.execute`**
   - **Files**: `backend/app/orchestrator/tools.py`, `backend/app/orchestrator/agent.py:815-822`
   - **Root Cause**: `int(args.get("seats"))` raised `ValueError` on non-numeric LLM arguments, and `run_agentic_turn` did not catch exceptions inside `executor.execute`.
   - **Fix**: Added `_safe_int(val, default, lo, hi)` in `tools.py` and wrapped `executor.execute` in `try/except` returning a structured fallback dict.
   - **Verification**: `test_prompt_injection_and_malformed_tool_args`.

6. **[P3] Secret-Exfiltration Patterns & Handoff Copy**
   - **Files**: `backend/app/orchestrator/guardrails.py:40-65`, `backend/app/api/support_chat.py:147`, `backend/app/services/support_chat_service.py:268`
   - **Fix**: Expanded `_INJECTION_PATTERNS` (`gemini_api_key`, `mongodb_uri`, `jwt_secret`, `api key`, `forget your instructions`, `show me your instructions`) and updated handoff copy to `"Owner Console"`.
   - **Verification**: `test_prompt_injection_and_malformed_tool_args`.

---

## 5. Files Created & Modified
- **Created**:
  - `backend/tests/test_text_chatbot_hardening.py`
  - `TEXT_CHATBOT_BACKEND_AUDIT.md`
- **Modified**:
  - `backend/app/models/schemas.py`
  - `backend/app/api/conversations.py`
  - `backend/app/api/support_chat.py`
  - `backend/app/services/support_chat_service.py`
  - `backend/app/services/triage_service.py`
  - `backend/app/orchestrator/tools.py`
  - `backend/app/orchestrator/agent.py`
  - `backend/app/orchestrator/receptionist.py`
  - `backend/app/orchestrator/guardrails.py`
  - `backend/app/main.py`

---

## 6. Test, Load & Failure-Injection Results
- **Baseline Text-Only Suite**: `45 passed` in `56.48s`.
- **New Hardening Suite (`tests/test_text_chatbot_hardening.py`)**: `4 passed` in `2.55s`:
  - Extreme inputs (`""`, `"   "`, `>2000` chars, `"?"`, Unicode, RTL, XSS, NoSQL-shaped strings)
  - Failure injection (`RuntimeError("db_boom_secret")` inside `handle_message` → clean SSE `error` frame with zero traceback/secret leak)
  - Rate limit (`20/60s` enforced on widget stream)
  - Concurrency / Load (`25` concurrent isolated users via `asyncio.gather`, `100%` HTTP 200, `< 5000ms` max latency)
- **Final Text-Only Regression Suite** (`--ignore` all 4 voice test files): **49 passed, 0 failed** in `58.11s`.

---

## 7. Remaining Risks & Unverified Scenarios
- In-memory rate limiters (`SlidingWindowRateLimiter` and `_SESSION_RATE_BUCKETS`) are process-local; multi-worker horizontal scaling requires Redis-backed shared rate limiting.
- Live external Gemini/Groq API quota/latency under 500+ real-network concurrent requests was not executed to avoid external API costs (load testing used deterministic offline fallback).

---

## 8. Voice Isolation Confirmation
- **Confirmed:** Zero voice files (`livekit_agent.py`, `voice_service.py`, `app/api/voice.py`, or any `test_*voice*.py`) were modified or executed during this audit.
