# OkGhumo — AI Receptionist & Saturday Command Center

OkGhumo is an AI-powered receptionist and operational command center for an adventure operator (**Ganga Rapids Adventure Co.**, concept demo). The AI handles customer enquiries across chat and voice, the FastAPI + MongoDB replica set backend enforces all capacity, hold, and safety rules transactionally, and the owner intervenes via the Saturday Command Center when human judgment is needed.

---

## 2-Minute Demo Guide

1. **Seed DB**: `cd backend && .venv/bin/python -m app.db.seed`
2. **Start App**: Run backend (`uvicorn app.main:app --reload --port 8000`) and frontend (`npm run dev`), then open `http://localhost:5173`.
3. **See the Magic**:
   - In **Customer AI Receptionist**, select **Kabir Das (38kg Bungee)** and send `"Can I book 83m bungee? My weight is 38 kg."` → Backend blocks (< 40 kg min) and suggests Giant Swing.
   - Switch to **Saturday Command Center** (`owner` / `okghumo-demo-pass`) and click **Play Demo Scenario** or **Simulate Heavy Rain** to watch live WebSocket pings, 6→9 group resize, and 3 PM batch cancellation recovery.

---

## Prerequisites

- **Python 3.12+**
- **Node.js 20+** and **npm**
- **MongoDB 7+ Replica Set (`rs0`)** running on `127.0.0.1:27017` (Docker or local `mongod` with `--replSet rs0`)

---

## Installation

### 1. Backend Setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

### 2. Frontend Setup

```bash
cd frontend
npm install
```

---

## Configuration

Edit `backend/.env` (see `backend/.env.example` for all variables):
- `MONGO_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0`
- `MONGO_DB_NAME=okghumo_demo`
- `APP_MODE=SIMULATED` (`SIMULATED` or `LIVE`)
- `OWNER_USERNAME=owner`
- `OWNER_PASSWORD=okghumo-demo-pass`
- Optional: `GEMINI_API_KEY`, `GROQ_API_KEY`, `BOLNA_API_KEY`, `BOLNA_AGENT_ID`
- Optional WhatsApp Business / Twilio: `WHATSAPP_BUSINESS_NUMBER` (defaults to `+919876543210`), `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_WEBHOOK_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and frontend `VITE_WHATSAPP_NUMBER`

Secrets are strictly server-side and never exposed to `frontend/`.

---

## Database Seeding & Reset

Seed or reset the deterministic Saturday demo dataset:

```bash
cd backend
.venv/bin/python -m app.db.seed
```

You can also reset from the Saturday Command Center **DemoBar** (`POST /api/demo/reset`, owner-authenticated).

---

## Startup

### Start Backend (Port 8000)

```bash
cd backend
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### Start Frontend (Port 5173)

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173`.

---

## Demo Login

- Switch to the **Saturday Command Center** tab in the UI.
- Username: `owner`
- Password: `okghumo-demo-pass`

---

## Testing

### Backend Tests (T1–T11)

```bash
cd backend
.venv/bin/pytest -v
```

### Frontend Tests, Typecheck & Production Build

```bash
cd frontend
npm run typecheck
npm run test
npm run build
```

---

## Troubleshooting

- **MongoDB Replica Set Error / Transaction Failure**: Ensure MongoDB is initialized as replica set `rs0` (`rs.initiate()`).
- **Port 8000 or 5173 in use**: Stop existing processes or change `--port` / `vite.config.ts`.
- **Voice shows `SIMULATED`**: Bolna keys are unset or `APP_MODE=SIMULATED`; recorded fallback and webhook simulation remain fully functional.

---

## Post-MVP / V2 Roadmap

- **Payment Gateway Integration**: Collect a refundable deposit via Razorpay/Stripe during the temporary hold phase to reduce no-shows.
- **Live Outbound Voice Calls**: Upgrade from simulated outbound outcomes to automated Bolna outbound calls for last-minute cancellation recovery.
- **Multi-Language Support (i18n)**: Full Hindi/English/regional language switching for diverse tourist demographics.
- **SaaS Multi-Tenancy**: Evolve from a single demo operator to multi-tenant onboarding with isolated MongoDB data and custom safety rules per operator.
