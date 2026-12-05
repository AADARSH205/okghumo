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
1. Go to [railway.app](https://railway.app) → **New Project → Deploy from GitHub repo** → select `AADARSH205/okghumo-gemini`.
2. In **Settings → Root Directory**, set it to `backend`.
3. Under **Variables**, add:
   - `APP_ENV=production`
   - `APP_MODE=LIVE`
   - `MONGO_URI=<your MongoDB Atlas connection string>`
   - `MONGO_DB_NAME=okghumo_demo`
   - `JWT_SECRET=<random-32-char-secret>`
   - `INTERNAL_API_KEY=<random-key>`
   - `BOLNA_WEBHOOK_SECRET=<random-secret>`
   - `OWNER_USERNAME=owner`
   - `OWNER_PASSWORD=<strong-password>`
   - `GEMINI_API_KEY=<your-gemini-key>`
   - `BOLNA_API_KEY=<your-bolna-key>`
   - `BOLNA_AGENT_ID=<your-bolna-agent-id>`
   - `CORS_ORIGINS=https://<your-vercel-app>.vercel.app,http://localhost:5173`
4. Copy your Railway public URL (e.g. `https://okghumo-backend.up.railway.app`).
5. Verify `https://<your-railway-url>/api/health/ready` returns `{"status": "ready"}`.

---

## Step 3: Vercel (Frontend)
1. Go to [vercel.com](https://vercel.com) → **Add New Project** → import `AADARSH205/okghumo-gemini`.
2. Set **Root Directory** to `frontend`.
3. Under **Environment Variables**, add:
   - `VITE_API_URL=https://<your-railway-url>` (no trailing slash)
4. Click **Deploy**.
5. Copy your Vercel URL (e.g. `https://okghumo.vercel.app`) and update `CORS_ORIGINS` on Railway if needed.

---

## Step 4: Seed Demo Data
Open your deployed Vercel app → **Saturday Command Center** → sign in → click **Reset Demo** (this seeds MongoDB Atlas deterministically).
