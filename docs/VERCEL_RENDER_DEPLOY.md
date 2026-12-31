# Deploying Bairiya Live (GitHub + Render + Vercel)

Made with love by **Baibhav Kumar**.

## 1. Push Code to GitHub
Create a new **private or public** GitHub repository named `bairiya` (do NOT add README/license on GitHub), then run:

```bash
cd /Users/baibhavkumar/Downloads/bairiya
git remote add origin https://github.com/<YOUR-USERNAME>/bairiya.git
git branch -M main
git push -u origin main
```

*(Secrets `.env`, local database `.pgdata`, and local uploads `.data` are already excluded by `.gitignore`.)*

---

## 2. Deploy Backend + PostgreSQL on Render
1. Go to [render.com](https://render.com) → **New** → **Blueprint**.
2. Select your `bairiya` GitHub repository.
3. Render automatically reads `render.yaml` and creates:
   - **`bairiya-db`** (PostgreSQL database)
   - **`bairiya-server`** (Express + Socket.IO API, runs Prisma migrations on build, auto-generates secure secrets)
4. After deploy finishes, copy your backend URL (e.g. `https://bairiya-server.onrender.com`).
5. Test health check: `https://bairiya-server.onrender.com/api/health` → should return `"status":"ok","db":"ok"`.

*(Tip: Render's free PostgreSQL expires after 30 days. Before launch, create a free forever PostgreSQL DB on [neon.tech](https://neon.tech) or [supabase.com](https://supabase.com) and paste its connection string into `DATABASE_URL` on Render.)*

---

## 3. Deploy Frontend PWA on Vercel
1. Go to [vercel.com](https://vercel.com) → **Add New Project** → import your `bairiya` GitHub repo.
2. Keep **Root Directory** as `.` (repo root — Vercel reads `vercel.json` automatically!).
3. Add these **Environment Variables** in Vercel:
   - `VITE_API_URL` = `https://bairiya-server.onrender.com`
   - `VITE_WS_URL` = `https://bairiya-server.onrender.com`
4. Click **Deploy** and copy your live frontend URL (e.g. `https://bairiya.vercel.app`).

---

## 4. Connect Vercel URL Back to Render (CORS)
1. Go back to Render → **`bairiya-server`** → **Environment**.
2. Update:
   - `CLIENT_ORIGIN` = `https://bairiya.vercel.app` *(exact URL, no trailing slash!)*
   - `PUBLIC_APP_URL` = `https://bairiya.vercel.app`
3. Click **Save Changes** (Render auto-restarts).

---

## 5. Optional Real-World Upgrades
- **Persistent encrypted media** (important because Render's free disk resets on restarts): Set `STORAGE_DRIVER=s3` + free **Cloudflare R2** keys in Render.
- **Email / SMS OTP**: Set `SMTP_*` (Resend / Brevo) or `TWILIO_*` in Render.
- **Reliable mobile-network video calls**: Add free TURN relay credentials (`TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` from Metered.ca or self-hosted `coturn`).
- **Push notifications**: Generate VAPID keys (`npx web-push generate-vapid-keys`) and set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` in Render.
- **Multiple backend instances**: Add free **Upstash Redis** (`REDIS_URL`).
