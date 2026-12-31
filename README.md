# Bairiya — End-to-End Encrypted Real-Time Messaging Platform

Bairiya is a privacy-first, full-stack messaging platform engineered with real-time WebSocket communication, genuine client-side end-to-end encryption (Signal Protocol X3DH + Double Ratchet + Ratcheted Sender Keys), WebRTC voice/video calling, encrypted attachments, 2FA, device management, and a zero-access admin dashboard.

## Quick Start (Local Development)

### Prerequisites
- Node.js `>= 20`
- PostgreSQL `>= 14`
- Optional: Redis (for horizontal scaling & multi-node presence), S3/MinIO (object storage), coturn (TURN relay), SMTP/Twilio (live OTP delivery), Google OAuth Client ID, VAPID keys (Web Push)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Edit .env with your DATABASE_URL and strong random secrets
```

### 3. Initialize Database & Seed
```bash
npm run db:generate
npm run db:push
npm run db:seed
```

Seeded demo accounts (password: `Bairiya@2026!`):
- Admin: `admin@bairiya.app` (`@bairiya_admin`)
- User 1: `aarav@bairiya.app` (`@aarav`)
- User 2: `maya@bairiya.app` (`@maya`)
- User 3: `kiran@bairiya.app` (`@kiran`)

### 4. Start Development Servers
```bash
npm run dev
```
- Web App (PWA): `http://localhost:5173`
- API & Socket.IO Server: `http://localhost:4000`
- Admin Dashboard: `http://localhost:5173/admin`

### 5. Run Verification Suite
```bash
npm run typecheck
npm run build
npm run test
```

## Documentation
- [Architecture Overview](docs/ARCHITECTURE.md)
- [REST & WebSocket API Reference](docs/API.md)
- [Security & Cryptography Specification](docs/SECURITY.md)
- [Deployment & Infrastructure Guide](docs/DEPLOYMENT.md)
- [Testing Report](docs/TESTING_REPORT.md)

## External Credentials Required for Full Production Deployment
The codebase includes complete integrations with graceful local fallbacks. Supply these in `.env` for production:
- `DATABASE_URL` — Managed PostgreSQL connection string
- `REDIS_URL` — Managed Redis connection string (multi-node Socket.IO adapter & presence)
- `GOOGLE_CLIENT_ID` & `VITE_GOOGLE_CLIENT_ID` — Google OAuth Sign-In
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` — Email OTP delivery
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` — SMS OTP delivery
- `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` — Encrypted media object storage
- `CLAMAV_HOST`, `CLAMAV_PORT` — Optional malware scanning daemon
- `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` — coturn relay for NAT traversal
- `SFU_PROVIDER` (`livekit` / `mediasoup`), `SFU_URL`, `SFU_API_KEY`, `SFU_API_SECRET` — Large-scale group video calls
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` — Web Push notifications (`npx web-push generate-vapid-keys`)

---

Made with love by **Baibhav Kumar**.
