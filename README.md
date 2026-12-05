# OkGhumo — AI Receptionist & Saturday Command Center

[![Live Frontend](https://img.shields.io/badge/Frontend-Vercel-000000?style=flat&logo=vercel)](https://okghumo-gemini.vercel.app/)
[![Backend](https://img.shields.io/badge/Backend-FastAPI_0.115-009688?style=flat&logo=fastapi)](./backend)
[![Database](https://img.shields.io/badge/Database-MongoDB_Replica_Set-47A248?style=flat&logo=mongodb)](./ARCHITECTURE.md)
[![AI](https://img.shields.io/badge/AI-Gemini_3.5_Flash_Lite-4285F4?style=flat&logo=google)](./backend/app/orchestrator/receptionist.py)

OkGhumo is an AI-powered adventure receptionist and operational Saturday Command Center built for **Ganga Rapids Adventure Co. / Bucketlistt** (covering 9 Indian adventure destinations and 252 verified experiences). The AI Concierge handles customer enquiries across Web Chat, Voice (STT/TTS & Bolna), and WhatsApp, while the FastAPI + MongoDB replica set backend enforces all capacity, temporary hold, and safety rules transactionally.

---

## 2-Minute Demo Guide

1. **Seed DB**: `cd backend && .venv/bin/python -m app.db.seed`
2. **Start App**: Run backend (`.venv/bin/uvicorn app.main:app --reload --port 8000`) and frontend (`cd frontend && npm run dev`), then open `http://localhost:5173`.
3. **See the Magic**:
   - **AI Concierge (Bottom-Right)**: Ask `"Tell me about rafting packages."` or `"Can I book 83m bungee? My weight is 38 kg."` → Backend enforces the 40 kg minimum and recommends Giant Swing.
   - **Saturday Command Center** (`owner` / `okghumo-demo-pass`): Click **Play Demo Scenario** or **Simulate Heavy Rain** to watch live WebSocket pings, 6→9 group resize, and 3 PM batch cancellation recovery.

---

## Key Features

- **AI Concierge 2.0**: Grounded RAG knowledge base (`knowledge_base.py`), multi-turn booking intake, English/Hindi/Hinglish support, SSE token streaming, and Siri-like browser Voice STT/TTS + WhatsApp tab inside one bottom-right widget.
- **Transactional Hold & Booking Engine**: MongoDB replica set ACID transactions (`run_transaction` with `TransientTransactionError` retry) preventing overselling on concurrent requests and supporting 6→9 group resizing.
- **Server-Side Safety Gate**: Enforces age, weight, guardian, and medical screening rules (`ALLOWED`, `BLOCKED`, `REVIEW`), escalating pregnancy disclosures to `NEEDS_OWNER_CALL`.
- **Saturday Command Center**: Real-time `SlotTracker`, WebSocket-powered `TriageFeed`, **3 PM Batch Cancellation Recovery**, **Knowledge-Gap Approval**, **Claim Verifier**, **Promises & Rescue Ledger**, **Group Passport & Roster**, and **CSV Daily Report Export**.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Backend** | Python 3.12, FastAPI `0.115.6`, Uvicorn `0.34.0`, Pydantic `2.10.6`, Motor `3.7.0`, PyMongo `4.11.1`, PyJWT `2.10.1` |
| **AI & Voice** | `google-genai` (`gemini-3.5-flash-lite`), Optional Groq (`llama-3.3-70b-versatile`), Bolna Voice API, Web Speech API |
| **Frontend** | React `18.3.1`, TypeScript, Vite `8`, Tailwind CSS `4`, Lucide React |
| **Database** | MongoDB 7+ Replica Set (`rs0` locally / MongoDB Atlas M0 in production) |
| **Testing** | Pytest + `pytest-asyncio` (backend), Vitest + Testing Library (frontend) |

---

## Project Architecture

```mermaid
flowchart LR
  UI["React UI + AI Concierge Widget"] -->|REST / SSE / WS| API["FastAPI Backend"]
  WA["WhatsApp / Bolna Voice Webhooks"] --> API
  API --> ORCH["Shared Conversation Orchestrator"]
  ORCH --> KB["Verified KB + RAG"]
  ORCH --> GEM["Gemini 3.5 Flash Lite"]
  ORCH --> SVC["Authoritative Services (Hold, Safety, Availability, Triage)"]
  SVC --> DB[("MongoDB Replica Set (ACID Txns)")]
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for full service boundaries, hold lifecycle, and `LIVE` vs `SIMULATED` modes, and [API_GUIDE.md](./API_GUIDE.md) for endpoint contracts.

---

## Project Structure

```text
okghumo/
├── backend/
│   ├── app/
│   │   ├── api/           # FastAPI routers (auth, conversations, support_chat, dashboard, tools, voice, whatsapp, reschedules, rescue, promises, passport, mcp_server, ws)
│   │   ├── core/          # Config, logging, JWT & session security
│   │   ├── db/            # MongoManager, indexes, ACID transaction runner, seed CLI
│   │   ├── models/        # Pydantic domain & API schemas
│   │   ├── orchestrator/  # Shared AI Receptionist orchestrator + SSE streaming
│   │   └── services/      # Business logic (Availability, Hold, Safety, Memory, KB, Triage, Claim, Reschedule, Rescue, Promises, Passport)
│   └── tests/             # Pytest suite (T1–T11, Concierge 2.0, E2E rehearsal)
├── frontend/
│   ├── public/media/      # Editorial SVG assets
│   └── src/
│       ├── components/    # HeroMapSection, EditorialSections, CustomerReceptionist, LiveChatWidget, CommandCenter, ImpactCalculator
│       ├── data/          # Editorial catalog & route fixtures
│       ├── hooks/         # Scroll-driven & reveal motion hooks
│       └── utils/         # Offline grounded concierge & WhatsApp helpers
├── gradio_app/            # Optional Hugging Face Gradio Spaces client
├── API_GUIDE.md           # Full REST, SSE, and WebSocket API reference
├── ARCHITECTURE.md        # System design, services, and hold lifecycle
├── DEPLOYMENT.md          # MongoDB Atlas + Railway + Vercel deployment guide
└── PRIVACY_AND_AUTH_REVIEW.md
```

---

## Getting Started

### Prerequisites
- **Python 3.12+**, **Node.js 20+**, **MongoDB 7+ Replica Set (`rs0`)** on `127.0.0.1:27017`

### Installation & Configuration
```bash
# 1. Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env

# 2. Frontend
cd ../frontend
npm install
```

Key `backend/.env` variables (see [backend/.env.example](./backend/.env.example)):
- `MONGO_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0`, `MONGO_DB_NAME=okghumo_demo`
- `APP_MODE=SIMULATED` (`SIMULATED` or `LIVE`)
- `OWNER_USERNAME=owner`, `OWNER_PASSWORD=okghumo-demo-pass`
- `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `GROQ_API_KEY`
- `BOLNA_API_KEY`, `BOLNA_AGENT_ID`, `BOLNA_WEBHOOK_SECRET`
- `WHATSAPP_BUSINESS_NUMBER`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_WEBHOOK_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`

### Seed, Run & Demo Login
```bash
# Seed deterministic Saturday fixtures
cd backend && .venv/bin/python -m app.db.seed

# Start Backend (Port 8000)
cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000

# Start Frontend (Port 5173)
cd frontend && npm run dev
```
Open `http://localhost:5173` (Owner Command Center login: `owner` / `okghumo-demo-pass`).

---

## Testing

```bash
# Backend suite
cd backend && .venv/bin/pytest -v

# Frontend typecheck, unit tests & production build
cd frontend && npm run typecheck && npm run test && npm run build
```

## Security and deployment notes

- Keep `backend/.env` local; it is ignored by Git. Start from `backend/.env.example` and supply provider credentials through your deployment's secret manager.
- The owner dashboard API and its live WebSocket require an owner JWT. MCP reads remain public, but hold-changing MCP calls require a trusted connector API key.
- Public login, demo voice/WhatsApp ingress, and MCP calls have process-local rate limits. For multi-instance production deployments, configure equivalent limits at the CDN/load-balancer or use a shared limiter.
- Rotate any credential that has ever been committed, sent in chat, or included in a screenshot before production use.

---

## Documentation Index

- [API_GUIDE.md](./API_GUIDE.md) — Endpoints, auth, SSE streaming, WebSockets, and MCP
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Services, data flow, hold lifecycle, and modes
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production setup on MongoDB Atlas, Railway, and Vercel
- [PRIVACY_AND_AUTH_REVIEW.md](./PRIVACY_AND_AUTH_REVIEW.md) — Security, DNC, consent, and secret hygiene
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) & [SUBMISSION_HANDOFF.md](./SUBMISSION_HANDOFF.md) — 8-minute demo & hackathon handoff

---

## Post-MVP / V2 Roadmap

- **Payment Gateway Integration**: Collect a refundable deposit via Razorpay/Stripe during the temporary hold phase.
- **Live Outbound Voice Calls**: Automated Bolna outbound calls for last-minute cancellation recovery.
- **Multi-Language Support (i18n)**: Expanded Hindi/English/regional language switching.
- **SaaS Multi-Tenancy**: Multi-operator onboarding with isolated MongoDB data and custom safety rules.
