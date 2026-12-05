# GEMINI_PROJECT_CONTEXT.md

> Persistent technical context for **OkGhumo — AI Adventure Receptionist & Saturday Command Center**.
> No secrets, credentials, API keys, or sensitive environment values are stored in this file.

---

## 1. Project Overview
OkGhumo is a full-stack, multi-channel AI Adventure Receptionist and Operations Command Center (powered by Bucketlistt catalog data across 9 Indian destinations and 252 verified experiences, centered on Rishikesh rafting & bungee operations).

Core capabilities:
- **Customer AI Receptionist (24×7 Hinglish & English Desk)**: Web Chat, SSE Streaming, Voice (Web Speech + Bolna readiness), and WhatsApp Business routing.
- **Authoritative Server-Side Guarantees**:
  - Multi-document MongoDB replica-set (`rs0`) ACID transactions for 15-minute temporary seat holds, 6→9 group resizing, confirmations, and cancellations.
  - Server-side safety screening (`ALLOWED`, `BLOCKED`, `REVIEW`, `UNKNOWN_CONDITION`) enforcing age, weight (kg), guardian, and medical rules.
  - Anti-hallucination RAG (`VERIFIED_KB`, `VERIFIED_CATALOG`, owner-approved FAQs/rules) + `knowledge_gaps` / `promises` uncertainty catcher.
- **Operator Saturday Command Center**: Owner JWT-protected dashboard with WebSocket live updates, triage queues (`NEEDS_OWNER_CALL`, `AUTO_HANDLED`, `SAFETY_BLOCKED`), dry-run & transactional whole-group rescheduling, 1-tap rule teaching, Trip Pass self-service recovery, and Group Passport check-in rosters.
- **MCP Server & External Clients**: JSON-RPC MCP endpoint (`/api/mcp`), ChatGPT plugin manifest (`chatgpt-plugin/`), and Gradio demo client (`gradio_app/`).

---

## 2. Technology Stack
- **Backend**: Python 3.12, FastAPI `0.115.6`, Uvicorn `0.34.0`, Motor `3.7.0` + PyMongo `4.11.1` (MongoDB 7 replica set `rs0`), Pydantic `>=2.12.5` + `pydantic-settings 2.7.1`, PyJWT `2.10.1`, `httpx 0.28.1`, `google-genai >=3.7.0` (`gemini-3.5-flash-lite` + optional Groq fallback), `pytest 8.3.4` + `pytest-asyncio 0.25.2`.
- **Frontend**: React `18.3.1`, TypeScript `6.0.2`, Vite `8.0.3`, Tailwind CSS `@tailwindcss/vite 4.2.2`, `lucide-react 1.47.0`, Vitest `4.1.2` + `@testing-library/react 16.3.2` + `jsdom 29.0.2`.
- **CI/CD**: GitHub Actions (`.github/workflows/verify.yml`) running MongoDB 7 `rs0` Docker container + `pytest -q`, and Node `.nvmrc` + `npm ci && npm run typecheck && npm run test && npm run build`.
- **Deployment Target** (`DEPLOYMENT.md`): MongoDB Atlas M0 (3-node replica set), Railway (`backend/`), Vercel (`frontend/`).

---

## 3. Repository Structure
```text
okghumo/
├── .github/workflows/verify.yml     # CI pipeline (backend + Mongo rs0 + frontend)
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI factory, lifespan, CORS, rate-limit middleware, routers
│   │   ├── core/                    # config.py, logging.py, rate_limit.py, security.py
│   │   ├── db/                      # mongo.py (23+ collections, indexes, run_transaction), seed.py
│   │   ├── models/schemas.py        # Pydantic request/response schemas
│   │   ├── orchestrator/            # agent.py, receptionist.py, tools.py, guardrails.py
│   │   ├── api/                     # 15 FastAPI routers (auth, conversations, dashboard, mcp_server, etc.)
│   │   └── services/                # 18 domain services (hold, availability, safety, knowledge_base, etc.)
│   ├── data/                        # eval_benchmark.jsonl, eval_100_cases.jsonl, training_dataset.jsonl
│   └── tests/                       # 19 pytest modules (34 tests covering T1-T11, 100-case eval, QA)
├── frontend/
│   ├── src/
│   │   ├── App.tsx                  # Root view switcher (customer, owner, trip-pass, group-passport)
│   │   ├── api.ts                   # Typed REST + SSE streaming client
│   │   ├── components/              # CustomerReceptionist, CommandCenter, LiveChatWidget, HeroMapSection, etc.
│   │   ├── data/okghumoEditorial.ts # Editorial copy, BASE_SLOTS, FAQs, 9-destination catalog data
│   │   ├── hooks/useMotionPrimitives.ts # IntersectionObserver reveal + scroll progress
│   │   ├── utils/                   # offlineConcierge.ts, whatsapp.ts
│   │   └── __tests__/App.test.tsx   # 8 Vitest integration tests
├── chatgpt-plugin/                  # MCP plugin packaging scripts and manifests
├── gradio_app/                      # Standalone Gradio demo UI client
└── *.md                             # ARCHITECTURE.md, API_GUIDE.md, DEPLOYMENT.md, etc.
```

---

## 4. Architecture & Data Flow
1. **Customer Message Flow**:
   - Frontend (`CustomerReceptionist.tsx` / `LiveChatWidget.tsx`) sends `POST /api/conversations/{session_id}/messages/stream` with `X-Session-Token` and `request_key`.
   - `conversations.py` validates session via `SessionService` (SHA-256 token hash lookup) and invokes `orchestrator.stream_message` -> `orchestrator.handle_message`.
   - `handle_message` checks `request_key` deduplication, sliding-window rate limit, records `customer_message` in `interactions`, assembles scoped memory (`MemoryService`), runs pre-flight guardrails (prompt injection, human handover, off-topic, medical/weight safety), and executes either `run_agentic_turn` (Gemini `gemini-3.5-flash-lite` / Groq with tool calling) or `_deterministic_fallback`.
   - Tool calls mutate MongoDB via `HoldService` (`run_transaction`), `SafetyService`, `AvailabilityService`, or `PromiseRuleService`, then persist `active_intent`, `assistant_reply`, and broadcast WebSocket activity to the Command Center.
2. **Auth & Security**:
   - **Customers**: Per-session random token (`secrets.token_urlsafe(32)`), stored as SHA-256 `token_hash` in `customer_sessions`, passed via `X-Session-Token`.
   - **Operators**: `POST /api/auth/login` issues HS256 JWT (`require_owner` Bearer auth).
   - **Internal Tools / Webhooks**: `X-API-Key` (`hmac.compare_digest`), `X-Webhook-Secret` for Bolna/WhatsApp.

---

## 5. Development, Testing & Build Commands
- **Backend tests** (requires MongoDB replica set `rs0` on `127.0.0.1:27017`):
  ```bash
  cd backend && .venv/bin/pytest -v
  ```
- **100-Case Deterministic Enquiry Benchmark**:
  ```bash
  cd backend && .venv/bin/pytest -v -s tests/test_100_enquiries.py
  ```
- **Run Backend Dev Server**:
  ```bash
  cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000
  ```
- **Frontend Checks & Build**:
  ```bash
  cd frontend && npm run typecheck && npm run test && npm run build
  ```
- **Run Frontend Dev Server** (proxies `/api` to `http://127.0.0.1:8000`):
  ```bash
  cd frontend && npm run dev
  ```

---

## 6. Known Issues & Technical Debt
1. **Process-Local In-Memory State**: `rate_limit.py`, `guardrails.py` (`_SESSION_RATE_BUCKETS`), `receptionist.py` (`_RECENT_REQUEST_RESULTS`), and `ws.py` (`ws_manager`) are process-local. Multi-worker deployments require Redis/shared store or sticky sessions.
2. **Duplicate Rate Limiters**: Both `main.py` (`SlidingWindowRateLimiter`) and `guardrails.py` (`_SESSION_RATE_BUCKETS`) implement separate sliding-window limiters.
3. **Duplicated Catalog / FAQ Data**: Catalog/pricing info exists in `knowledge_base.py`, `mcp_server.py`, `frontend/src/utils/offlineConcierge.ts`, `okghumoEditorial.ts`, and `gradio_app/app.py`.
4. **Large Monolithic Modules**: `CommandCenter.tsx` (1,862 lines), `okghumoEditorial.ts` (1,065 lines), `seed_service.py` (1,003 lines), `LiveChatWidget.tsx` (964 lines), `CustomerReceptionist.tsx` (806 lines), `receptionist.py` (731 lines).
5. **Unused Directory**: `backend/app/repositories/` is currently empty.
6. **LLM Free-Tier Quota**: `gemini-3.5-flash-lite` free tier caps at 15 RPM (`429 RESOURCE_EXHAUSTED` under burst load); mitigated by Groq fallback and deterministic orchestrator fallback.

---

## 7. Engineering Conventions & Rules
- **UI Freeze Policy**: Do not alter existing CSS (`frontend/src/index.css`), colors, typography, layout, animations, or page structure unless explicitly requested.
- **No Unverified Claims**: All prices, slots, holds, and safety rules must come from MongoDB / `knowledge_base.py` / `safety_service.py`.
- **Verification Gate**: Always run `cd backend && .venv/bin/pytest -v` and `cd frontend && npm run typecheck && npm run test && npm run build` before committing/pushing.
