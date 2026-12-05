# OkGhumo — AI Receptionist & Saturday Command Center

OkGhumo is an AI-powered receptionist and operational command center for an adventure operator (**Ganga Rapids Adventure Co.**, concept demo). The AI handles customer enquiries across chat and voice, the FastAPI + MongoDB replica set backend enforces all capacity, hold, and safety rules transactionally, and the owner intervenes via the Saturday Command Center when human judgment is needed.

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
