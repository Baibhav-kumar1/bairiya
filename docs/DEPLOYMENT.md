# Bairiya Deployment Guide

## Option 1: Docker Compose (Recommended Full Stack)
Includes PostgreSQL, Redis, MinIO (S3-compatible object storage), coturn (TURN/STUN), Node.js API/Socket.IO server, and Nginx-served React PWA.

```bash
cp .env.example .env
# Set strong JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, MASTER_ENCRYPTION_KEY, CSRF_SECRET, POSTGRES_PASSWORD
docker compose up --build -d
```

## Option 2: Managed Cloud Production
1. **Database**: Provision PostgreSQL 16 (RDS / Supabase / Neon / Railway). Run:
   ```bash
   npx prisma migrate deploy --schema=apps/server/prisma/schema.prisma
   ```
2. **Cache & Pub/Sub**: Provision Redis 7 and set `REDIS_URL` for horizontal Socket.IO scaling.
3. **Storage**: Provision AWS S3 / Cloudflare R2 / MinIO bucket and set `STORAGE_DRIVER=s3`, `S3_*` credentials.
4. **Calling (NAT & Group Scale)**:
   - Deploy `coturn` using `infra/docker/coturn.conf` with TLS (`5349`).
   - For large group calls (>6 participants), deploy LiveKit or mediasoup and set `SFU_PROVIDER`, `SFU_URL`, `SFU_API_KEY`, `SFU_API_SECRET`.
5. **TLS**: Terminate HTTPS/WSS at Cloudflare, Caddy, or Nginx with HSTS enabled, and set `COOKIE_SECURE=true`.
