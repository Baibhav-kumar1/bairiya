# Bairiya Security & Cryptography Documentation

## End-to-End Encryption (E2EE)
Bairiya uses established, reviewed protocols and standard browser cryptographic APIs — zero custom encryption algorithms.

### 1. Direct (1:1) Messaging — Signal Protocol
- Library: `@privacyresearch/libsignal-protocol-typescript` (X3DH + Double Ratchet over Curve25519, AES-256-CBC, HMAC-SHA256, HKDF).
- Each device generates its own Identity Key Pair, Registration ID, Signed Pre-Key, and batch of One-Time Pre-Keys locally in IndexedDB.
- Only **public** keys are uploaded to `/api/keys/bundle`. Private keys never leave the device.
- One-Time Pre-Keys are atomically marked consumed during X3DH bundle fetch so forward secrecy holds from the first message.
- Sender stores an encrypted self-copy envelope using a local HKDF-derived AES-256-GCM key to decrypt sent history cleanly across reloads.

### 2. Group Messaging — Ratcheted Sender Keys
- Each sender generates a random 256-bit group chain key per group.
- Every outgoing message ratchets the chain key forward with `HKDF-SHA256` to produce a unique AES-256-GCM message key and next chain key (forward secrecy).
- Out-of-order skipped keys are cached locally up to a bounded window.
- Sender Keys are distributed over pairwise 1:1 Signal E2EE channels.
- Removing a member triggers a `rotateSenderKey` event so remaining peers rotate to a fresh Sender Key.

### 3. Encrypted Attachments
- Before upload, every file/voice note is encrypted locally with a fresh random 256-bit AES-256-GCM key and 12-byte IV.
- A SHA-256 digest of the ciphertext is recorded inside the E2EE message envelope and verified upon download before decryption.
- Server stores only opaque `application/octet-stream` blobs and enforces conversation membership for downloads (even admins are blocked with `403`).

### 4. Key Backup & Safety Numbers
- User-controlled key backup encrypts the local key store with `PBKDF2-SHA256` (310,000 iterations, random 16-byte salt) + `AES-256-GCM`.
- Symmetric 60-digit Safety Numbers (`SHA-512` over sorted public identity keys) allow users to verify zero man-in-the-middle attacks.

## Authentication & Platform Hardening
- **Passwords**: Argon2id (`memoryCost: 65536 KiB`, `timeCost: 3`, `parallelism: 1`).
- **Sessions**: Short-lived JWT access tokens + rotating HttpOnly `SameSite=Strict` refresh token cookies with SHA-256 hashing and reuse/replay detection (revokes all sessions on the compromised device).
- **Brute-force Protection**: Account lockout after 5 failed attempts (15 min) + endpoint-specific rate limiting (`globalLimiter`, `authLimiter`, `otpLimiter`, `uploadLimiter`).
- **2FA**: RFC 6238 TOTP (secret encrypted at rest using AES-256-GCM with `MASTER_ENCRYPTION_KEY`) + 8 Argon2id-hashed single-use recovery codes.
- **CSRF / XSS / Headers**: Double-submit `X-CSRF-Token` validation for cookie routes, `helmet` security headers, strict CORS allowlist, Zod validation on all inputs, `X-Content-Type-Options: nosniff`.
- **Logging**: Pino structured logger with automatic redaction of passwords, tokens, ciphertexts, OTPs, private keys, and file keys.
- **Privacy-first Push**: Web Push payloads never include decrypted message contents.
- **Zero-Access Admin**: RBAC (`ADMIN`/`MODERATOR`) with immutable `AuditLog`; admin endpoints never expose envelopes, keys, backups, or private attachments.
- **Additional Defense-in-Depth**:
  - `x-powered-by` disabled, strict production CSP, HSTS (`preload`), `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy`, `X-Permitted-Cross-Domain-Policies: none`.
  - `Cache-Control: no-store` on all authenticated API namespaces (`/api/auth`, `/api/keys`, `/api/admin`, `/api/conversations`, `/api/media`, `/api/users`).
  - Timing-safe CSRF double-submit verification (`crypto.timingSafeEqual`).
  - Storage path-traversal containment (`path.resolve` root check) + `0o600` file permissions on local encrypted blobs.
  - Per-socket sliding-window anti-flood rate limiting on Socket.IO (`message:send`, `typing:start`) + REST `messageLimiter` and `adminLimiter`.
  - Common weak password denylist enforced in shared Zod schemas.
  - Periodic server hygiene cleanup of expired messages, stale OTPs, and expired sessions.
  - Optional client-side **Device Screen Lock (PIN)** (salted SHA-256 hash stored locally, idle auto-lock after 5 minutes + instant lock button).
