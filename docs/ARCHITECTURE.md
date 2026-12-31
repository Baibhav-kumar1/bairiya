# Bairiya Architecture

## Monorepo Layout
```
bairiya/
  apps/
    server/     Express + Socket.IO + Prisma (PostgreSQL) + Argon2id + Redis Adapter
    web/        React 18 + TypeScript + Vite + Tailwind CSS + Framer Motion + PWA
  packages/
    shared/     Shared Zod validation schemas, DTOs, and E2EE payload interfaces
  infra/
    docker/     Dockerfiles, Nginx config, coturn TURN/STUN config
  docs/         Architecture, API, Security, Deployment, and Testing docs
```

## Key Design Decisions

### 1. Client-Side E2EE Storage & Zero-Access Server
- Private identity keys, signed pre-keys, one-time pre-keys, and Signal sessions live exclusively in the browser's IndexedDB (`BairiyaSignalStore`).
- The backend `Message` table contains **no plaintext column**. Encrypted payloads are stored per-recipient in `MessageEnvelope`.
- Admin dashboard APIs strictly query metadata (`COUNT`, timestamps, status, reports, audit logs) and never expose `MessageEnvelope`, `EncryptedKeyBackup`, or private keys.

### 2. Real-Time Delivery & Idempotency
- Every message carries a client-generated `clientMessageId` with a database `UNIQUE` constraint.
- Socket.IO acknowledgements + REST fallback ensure reliable delivery across flaky mobile networks without duplicate messages.
- Conversations maintain a monotonically increasing `serverSeq` for cursor pagination and accurate unread counters.

### 3. Horizontal Scalability
- `apps/server/src/lib/cache.ts` abstracts presence, caching, and pub/sub behind `CacheBackend`.
- When `REDIS_URL` is provided, Socket.IO automatically attaches `@socket.io/redis-adapter` so multiple Node.js server replicas share rooms, typing indicators, presence, and WebRTC signaling.

### 4. WebRTC Calling & SFU Evolution
- 1:1 audio/video calls use direct peer-to-peer WebRTC (DTLS-SRTP encrypted) with STUN/TURN fallback via `coturn`.
- Network interruptions trigger automatic `pc.restartIce()` recovery; live quality metrics come from `RTCPeerConnection.getStats()`.
- Group calling supports immediate WebRTC mesh rooms and includes a clean SFU token endpoint (`/api/calls/sfu-token`) ready for LiveKit or mediasoup scaling.
