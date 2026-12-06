# Deploying OkGhumo (MongoDB Atlas + Railway + Vercel)

## Step 1: MongoDB Atlas (Database)
1. Go to [cloud.mongodb.com](https://cloud.mongodb.com) and create a free **M0 Cluster** (M0 is automatically a 3-node replica set, which supports ACID transactions).
2. Create a database user (e.g. `okghumo_app` with a strong password).
3. Under **Network Access**, click **Add IP Address** → **Allow Access from Anywhere** (`0.0.0.0/0`) so Railway can connect.
4. Click **Connect → Drivers** and copy your connection string:
   ```text
   mongodb+srv://okghumo_app:<PASSWORD>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   ```

---

## Step 2: Railway (Backend)
1. Go to [railway.app](https://railway.app) → **New Project → Deploy from GitHub repo** → select `AADARSH205/okghumo`.
2. In **Settings → Root Directory**, set it to `backend`.
3. Under **Variables**, add:
   - `APP_ENV=production`
   - `APP_MODE=LIVE`
   - `ALLOW_DEMO_RESET=false` (demo reset & weather simulation endpoints return HTTP 403 in production)
   - `MONGO_URI=<your production MongoDB Atlas connection string>`
   - `MONGO_DB_NAME=okghumo_prod` (must NOT share the same database as `DEMO_MONGO_DB_NAME`)
   - `DEMO_MONGO_URI=<optional isolated demo cluster URI, distinct from MONGO_URI>`
   - `DEMO_MONGO_DB_NAME=okghumo_demo`
   - `JWT_SECRET=<unique random 32+ char secret>`
   - `INTERNAL_API_KEY=<unique random 32+ char key>`
   - `VOICE_WEBHOOK_SECRET=<unique random 32+ char secret>`
   - `WHATSAPP_VERIFY_TOKEN=<unique random token>`
   - `WHATSAPP_WEBHOOK_SECRET=<unique random 32+ char secret>`
   - `OWNER_USERNAME=<non-default operator username>`
   - `OWNER_PASSWORD=<strong unique 16+ char password>`
   - `GEMINI_API_KEY=<your-gemini-key>`
   - `LIVEKIT_URL=<your LiveKit project URL>`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` for live browser voice
   - For a separate LiveKit worker service, configure the LiveKit variables, the same `VOICE_WEBHOOK_SECRET` and `INTERNAL_API_KEY`, and `OKGHUMO_API_URL` pointing to the backend. Set `USE_GEMINI_LIVE=1` with `GEMINI_API_KEY` for Gemini Live.
   - For the Vapi browser assistant, follow the [Vapi voice setup](./README.md#vapi-voice-setup) and give its saved assistant and function tool the signed callback at `/api/webhooks/vapi/browser`.
   - `CORS_ORIGINS=https://<your-vercel-app>.vercel.app` (wildcards `*` are rejected in production)
4. **Production Security Rules (Fail-Closed Startup):**
   - `create_app()` runs `validate_production_security(settings)` at boot when `APP_ENV=production` or `APP_MODE=LIVE`.
   - Startup rejects known development defaults, secrets shorter than their configured minimum, reused signing and webhook secrets, and wildcard CORS origins. The JWT signing secret requires at least 32 characters and the internal key and webhook secrets require at least 24.
   - Rotate all secrets immediately if any secret was ever committed to git, `.env`, or shared logs.
5. Copy your Railway public URL (e.g. `https://okghumo-backend.up.railway.app`).
6. Verify `https://<your-railway-url>/api/health/ready` returns HTTP 200 with `"status": "ready"`. HTTP 503 means the backend has not reached MongoDB.

---

## Step 3: Vercel (Frontend)
1. Go to [vercel.com](https://vercel.com) → **Add New Project** → import `AADARSH205/okghumo`.
2. Set **Root Directory** to `frontend`.
3. Under **Environment Variables**, add:
   - `VITE_API_URL=https://<your-railway-url>` (no trailing slash)
4. Click **Deploy**.
5. Copy your Vercel URL (e.g. `https://okghumo.vercel.app`) and update `CORS_ORIGINS` on Railway if needed.

---

## Step 4: Demo / Staging Environment Only
In **non-production** (`APP_ENV=development` or `APP_ENV=staging` with `ALLOW_DEMO_RESET=true` and an isolated `DEMO_MONGO_DB_NAME`), open the **Saturday Command Center** → sign in → click **Reset Demo** to seed synthetic data. Production (`APP_ENV=production` / `APP_MODE=LIVE`) blocks `/api/demo/reset` and `/api/demo/weather` with HTTP `403` and skips auto-seeding at startup.
