<div align="center">

# OkGhumo

**24×7 Multilingual AI Receptionist & Saturday Operations Command Center for Adventure Operators**

[![Live Website](https://img.shields.io/badge/Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel)](https://okghumo-gemini.vercel.app/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115.6-009688?style=for-the-badge&logo=fastapi&logoColor=white)](./backend)
[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=for-the-badge&logo=react&logoColor=black)](./frontend)
[![MongoDB](https://img.shields.io/badge/MongoDB-Replica_Set-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](./ARCHITECTURE.md)
[![Vapi](https://img.shields.io/badge/Voice-Vapi-4285F4?style=for-the-badge)](#vapi-voice-setup)

*Built for **Ganga Rapids Adventure Co. / Bucketlistt** — handling enquiries across Web Chat, Vapi Voice, and WhatsApp in Hindi, English, and Hinglish while enforcing capacity, 15-minute holds, and safety rules transactionally.*

[Live Demo](https://okghumo-gemini.vercel.app/) · [Architecture](./ARCHITECTURE.md) · [API Guide](./API_GUIDE.md) · [Deployment](./DEPLOYMENT.md)

</div>

---

## Table of Contents

- [Overview](#overview)
- [Key Features](#key-features)
- [Live Demo & 2-Minute Walkthrough](#live-demo--2-minute-walkthrough)
- [Tech Stack](#tech-stack)
- [System Architecture](#system-architecture)
- [Installation & Setup](#installation--setup)
- [Environment Variables](#environment-variables)
- [Testing & Verification](#testing--verification)
- [Project Structure](#project-structure)
- [Documentation Index](#documentation-index)
- [Security & Ground Rules](#security--ground-rules)
- [Roadmap](#roadmap)

---

## Overview

On a busy Saturday, adventure operators lose bookings when guides are on the river, callbacks pile up, and last-minute weather cancellations hit. **OkGhumo** pairs a **customer-facing AI Receptionist** with a **single-screen Saturday Command Center** so operators never miss an enquiry or oversell a raft:

- **Never promises unavailable seats:** Every availability check, 15-minute temporary hold, and 6→9 group resize runs inside MongoDB replica set ACID transactions.
- **Deterministic safety gates:** Age, weight, guardian, and medical screening rules are enforced server-side—never guessed by an LLM.
- **Grounded voice & chat:** Works across **Web Chat**, **Vapi WebRTC Voice**, and **WhatsApp** in **Hindi**, **English**, and **Hinglish**.

---

## Key Features

### 1. 24×7 Multilingual AI Receptionist
- **Hindi, English & Hinglish:** Natural code-switching across Web Chat, Vapi Voice, and WhatsApp.
- **Scoped Customer Memory:** Remembers returning guests, active holds, and mid-conversation group-size updates (e.g. `6 → 9` seats) without restarting from zero.
- **Grounded RAG & Streaming:** Uses verified catalog data (`knowledge_base.py`), SSE token streaming, and an out-of-domain guard that refuses unsupported queries without hallucinating.

### 2. Transactional Holds & Safety Engine
- **Zero-Oversell ACID Transactions:** `run_transaction` with `TransientTransactionError` retries guarantees atomic seat holds and resizes under concurrent load.
- **Server-Side Safety Validation:** Enforces minimum/maximum age & weight limits (`ALLOWED`, `BLOCKED`, `REVIEW`) and escalates medical disclosures (such as pregnancy) to `NEEDS_OWNER_CALL`.

### 3. Vapi Voice Assistant
- Browser calls support microphone selection, mute, live captions, and interruption.
- The Vapi assistant calls OkGhumo’s shared booking desk for verified prices, availability, safety rules, holds, and staff escalation.

### 4. Saturday Command Center
- **Today's To-Do & Promise Board:** Surfaces pending callbacks, active temporary holds, safety alerts, and estimated revenue at risk.
- **3 PM Weather Cancel & Rescue:** Simulates heavy rain / batch cancellation, moves whole groups together where capacity permits, and flags unplaced groups for owner outreach.
- **1-Tap Rule Teaching & Claim Verifier:** Approves unanswered guest questions into live FAQ rules and verifies every AI price/seat claim against immutable snapshots.

---

## Live Demo & 2-Minute Walkthrough

- **Production Frontend:** [https://okghumo-gemini.vercel.app/](https://okghumo-gemini.vercel.app/)
- **Owner Console Login:** `owner` / `okghumo-demo-pass` *(synthetic concept operator)*

1. **Try the AI Receptionist:**
   - Open the **24×7 Hinglish & English Desk** or bottom-right **AI Concierge** widget.
   - Ask `"4 logon ke liye Saturday 10:30 AM rafting hold kar do"` to create a live 15-minute temporary hold, or `"My weight is 38 kg, can I do 83m bungee?"` to trigger the safety gate.
2. **Open the Saturday Command Center:**
   - Click **Open Owner Console** and sign in with `owner` / `okghumo-demo-pass`.
   - Use **Run Sample Day**, **Test Rain Alert**, or **Cancel 3 PM Trip** to watch live WebSocket updates, group rescheduling, and callback triage.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Backend** | Python 3.12, FastAPI `0.115.6`, Uvicorn `0.34.0`, Pydantic `>=2.12.5`, Motor `3.7.0`, PyMongo `4.11.1`, PyJWT `2.10.1`, HTTPX `0.28.1` |
| **AI & Voice** | `google-genai` (`gemini-3.5-flash-lite`), Optional Groq (`openai/gpt-oss-20b`), Vapi Web SDK, Web Speech API for support chat |
| **Frontend** | React `18.3.1`, TypeScript `6.0`, Vite `8.0`, Tailwind CSS `4.2`, `@vapi-ai/web`, Lucide React |
| **Database** | MongoDB 7+ Replica Set (`rs0` locally / MongoDB Atlas in production) |
| **Testing** | Pytest + `pytest-asyncio` (backend), Vitest + Testing Library + `tsc` (frontend) |

---

## System Architecture

```mermaid
flowchart LR
  UI["React Frontend"] -->|REST / SSE / WS| API["FastAPI Backend"]
  UI -->|WebRTC| VAPI["Vapi Assistant"]
  VAPI -->|Signed lifecycle events and function calls| API
  WA["WhatsApp Ingress"] --> API
  API --> ORCH["Conversation Orchestrator"]
  ORCH --> KB["Verified KB + RAG"]
  ORCH --> LLM["Gemini / Deterministic Fallback"]
  ORCH --> SVC["Authoritative Services (Hold, Safety, Availability, Rescue)"]
  SVC --> DB[("MongoDB Replica Set (ACID Txns)")]
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for service boundaries and hold lifecycle details, and [API_GUIDE.md](./API_GUIDE.md) for REST, SSE, WebSocket, and MCP contracts.

---

## Installation & Setup

### Prerequisites
- **Python 3.12+**
- **Node.js 20+**
- **MongoDB 7+ Replica Set (`rs0`)** running on `127.0.0.1:27017`

### 1. Backend Setup
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env

# Seed deterministic Saturday fixtures
.venv/bin/python -m app.db.seed

# Start FastAPI server (Port 8000)
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### 2. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Environment Variables

Configure these in `backend/.env` (see [backend/.env.example](./backend/.env.example)):

| Variable | Purpose | Default / Example |
|---|---|---|
| `MONGO_URI` | MongoDB replica set connection string | `mongodb://127.0.0.1:27017/?replicaSet=rs0` |
| `MONGO_DB_NAME` | Target database name | `okghumo_demo` |
| `APP_MODE` | Runtime mode (`SIMULATED` or `LIVE`) | `SIMULATED` |
| `OWNER_USERNAME` / `OWNER_PASSWORD` | Demo Command Center login | `owner` / `okghumo-demo-pass` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | LLM orchestration (`google-genai`) | `gemini-3.5-flash-lite` |
| `GROQ_API_KEY` | Optional secondary LLM provider | *(optional)* |
| `VAPI_PRIVATE_API_KEY`, `VAPI_ORG_ID`, `VAPI_ASSISTANT_ID` | Server-side Vapi provisioning and browser token signing | Required for voice calls |
| `VAPI_WEBHOOK_SECRET` | Dedicated Vapi HMAC secret, minimum 32 characters | Required for voice calls |
| `VAPI_WEBHOOK_URL`, `VAPI_WEBHOOK_CREDENTIAL_ID` | Public HTTPS endpoint and Vapi dashboard credential ID | Required for assistant provisioning |
| `CORS_ORIGINS` | Frontend origins permitted to call the backend | Include the deployed frontend origin |
| `VAPI_WEB_ORIGIN` | Optional single browser origin allowed to request Vapi call tokens | Defaults to the explicit CORS origins |
| `INTERNAL_API_KEY` | Existing server-to-server tool auth | Required in production |
| `WHATSAPP_*` / `TWILIO_*` | Optional Meta or Twilio WhatsApp config | `SIMULATED` |

Frontend (`frontend/.env`):
- `VITE_API_URL` — Backend URL (e.g. `http://localhost:8000` locally or Railway URL in production)
- `VITE_WHATSAPP_NUMBER` — Display/link WhatsApp number for demo links

## Vapi voice setup

1. In the [Vapi dashboard](https://dashboard.vapi.ai/), copy your private API key and organization ID. Keep the key in the backend environment. The browser receives an origin- and assistant-scoped public JWT that expires after two minutes.
2. In **Integrations → Server Configuration**, create an HMAC custom credential. Use a unique secret of at least 32 characters and copy it to `VAPI_WEBHOOK_SECRET`. Select SHA-256, hex encoding, headers `x-signature` and `x-timestamp`, and payload format `{timestamp}.{body}`. Leave the signature prefix and Base64 secret options off. Set `VAPI_WEBHOOK_CREDENTIAL_ID` to the credential ID. Use Vapi retries with a total delay under five minutes. [Vapi signing configuration](https://docs.vapi.ai/server-url/end-of-call-report#verify-requests)
3. Set `VAPI_WEBHOOK_URL` to your public backend URL ending in `/api/webhooks/vapi/browser`. For local tests with actual Vapi callbacks, use a public HTTPS tunnel to the backend and add your local frontend origin to `CORS_ORIGINS`. In production, use the deployed HTTPS origin in both `CORS_ORIGINS` and Vapi’s allowed origin configuration where applicable.
4. From `backend`, run `.venv/bin/python configure_vapi.py`. Save the printed `VAPI_ASSISTANT_ID` in the backend environment and restart the API. Run the command with that ID set to update the dedicated assistant. The command publishes its model, voice, transcription, tool, webhook and call-limit settings.
5. Open the receptionist, select a microphone and language, consent, and start a call. Ask about live availability, speak over a response, and end the call. Confirm the saved transcript and call status, and confirm delivery of `tool-calls` and `end-of-call-report` in the Vapi dashboard. Check funding and model availability in the Vapi account if setup fails.

Live calls use Deepgram Nova 3, OpenAI GPT-5 mini and Vapi Voices V2 with Vapi-managed fallback. OkGhumo stores text transcripts in MongoDB after consent. This assistant disables audio and video recording. Production calls use a fresh guest profile since the receptionist’s phone field is unverified. The support chat widget still supports speech input and playback in its own conversation.

For migration, retire the separate Railway voice worker after the Vapi smoke test. Existing historical call records can remain in MongoDB. The backend deployment uses the regular web service only. [Web call configuration](https://docs.vapi.ai/quickstart/web)

---

## Testing & Verification

```bash
# Backend test suite (58 tests: API, ACID holds, safety gates, voice pipeline & latency)
cd backend && .venv/bin/pytest -v

# Frontend typecheck, unit tests (32 tests across 6 files), and production build
cd frontend && npm run typecheck && npm test && npm run build
```

- **Oki voice:** Vapi handles receptionist calls. The independent support chat widget retains browser speech input and optional server STT/TTS.

---

## Project Structure

```text
okghumo/
├── backend/
│   ├── app/
│   │   ├── api/              # FastAPI routers (auth, conversations, dashboard, tools, voice, whatsapp, rescue, promises, passport, ws)
│   │   ├── core/             # Config, logging, rate limiting, JWT & webhook security
│   │   ├── db/               # MongoManager, indexes, ACID transaction runner, seed CLI
│   │   ├── models/           # Pydantic domain & API schemas
│   │   ├── orchestrator/     # Shared AI Receptionist orchestrator + guardrails + SSE
│   │   └── services/         # Availability, Hold, Safety, Memory, KB, Triage, Claim, Reschedule, Rescue, Promises, Passport
│   ├── configure_vapi.py     # Create or update the saved Vapi assistant
│   ├── requirements.txt      # FastAPI backend dependencies
│   ├── railway.json          # Railway web service config
│   └── tests/                # Pytest test suite
├── frontend/
│   ├── public/media/         # Editorial SVG assets
│   └── src/
│       ├── components/       # HeroMapSection, EditorialSections, CustomerReceptionist, LiveChatWidget, CommandCenter, ImpactCalculator
│       ├── data/             # Editorial catalog & route fixtures
│       ├── hooks/            # Scroll-driven & reveal motion hooks
│       ├── utils/            # Grounded offline fallback & WhatsApp helpers
│       └── __tests__/        # Vitest + Testing Library specs
├── gradio_app/               # Optional Gradio Spaces client
├── API_GUIDE.md              # REST, SSE, WebSocket, and MCP API reference
├── ARCHITECTURE.md           # System architecture and hold lifecycle
├── DEPLOYMENT.md             # MongoDB Atlas, Railway, and Vercel setup
└── PRIVACY_AND_AUTH_REVIEW.md
```

---

## Documentation Index

- [API_GUIDE.md](./API_GUIDE.md) — Endpoints, authentication, SSE streaming, WebSockets, and MCP
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Services, data flow, hold lifecycle, and runtime modes
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production deployment on MongoDB Atlas, Railway, and Vercel
- [PRIVACY_AND_AUTH_REVIEW.md](./PRIVACY_AND_AUTH_REVIEW.md) — Security controls, DNC, voice consent, and secret hygiene
- [DATA_PROVENANCE.md](./DATA_PROVENANCE.md) — Hackathon synthetic dataset architecture & market research transparency
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) & [SUBMISSION_HANDOFF.md](./SUBMISSION_HANDOFF.md) — Demo walkthrough & submission handoff

---

## Security, Data Provenance & Hackathon Compliance

- **Synthetic operational data (`SYNTHETIC_DEMO`):** All seeded operator catalogs, slot counts, bookings, leads, check-in records, and expenses in demo mode are 100% synthetic with `data_source`, `data_classification`, `is_synthetic`, `generated_at`, and `dataset_version` metadata and zero real customer PII.
- **Research transparency (`REAL_WORLD_RESEARCH`):** Problem discovery and Single Window compliance insights are documented separately from synthetic operational fixtures (see [DATA_PROVENANCE.md](./DATA_PROVENANCE.md) and [OPERATOR_INTERVIEW_GUIDE.md](./OPERATOR_INTERVIEW_GUIDE.md)).
- **Demo DB isolation:** Production mode (`APP_ENV=production` / `APP_MODE=LIVE`) skips auto-seeding and blocks `/api/demo/reset` and `/api/demo/weather` with HTTP `403`.

- **No frontend secrets:** All LLM, database, webhook, and Vapi API secrets remain strictly server-side (`backend/.env` is gitignored).
- **Consent-gated voice:** `POST /api/voice/session` enforces consent for voice processing and transcript storage (`HTTP 403` if declined).
- **Scoped access & rate limiting:** Owner dashboard routes require JWT auth; public chat, login, and voice endpoints enforce rate limits.
- **Concept demo labeling:** Simulated channels and the illustrative impact calculator (`"Illustrative, not revenue."`) are explicitly labeled.

---

## Roadmap

- **Payment Gateway Integration:** Collect a refundable 10% deposit via Razorpay/Stripe during the 15-minute hold window.
- **Multi-Operator Onboarding:** Tenant switcher and self-serve operator setup in the Saturday Command Center.
- **Expanded Regional Voice Support:** Additional Indian language packs beyond Hindi, English, and Hinglish.
