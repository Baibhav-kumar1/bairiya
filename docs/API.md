# Bairiya API & WebSocket Reference

## Authentication (`/api/auth`)
- `GET /api/auth/providers` — Check configured OAuth & dev OTP mode.
- `POST /api/auth/register` — Register with email, optional E.164 phone, username, displayName, password (Argon2id).
- `POST /api/auth/login` — Authenticate with email/username/phone + password (+ optional TOTP `totpCode` or `recoveryCode`).
- `POST /api/auth/google` — Verify Google OAuth ID token.
- `POST /api/auth/refresh` — Rotate HttpOnly refresh token cookie (with replay detection) and issue new access JWT.
- `POST /api/auth/logout` — Revoke current session and clear cookies.
- `GET /api/auth/me` — Fetch authenticated profile, privacy, and notification settings.
- `POST /api/auth/otp/request` — Request 6-digit OTP (`VERIFY_EMAIL`, `VERIFY_PHONE`, `LOGIN`, `RESET_PASSWORD`).
- `POST /api/auth/otp/verify` — Verify OTP (max 5 attempts).
- `POST /api/auth/password-reset/confirm` — Confirm OTP reset, update Argon2id hash, revoke all previous sessions.
- `POST /api/auth/2fa/setup` — Generate TOTP secret + QR code data URL.
- `POST /api/auth/2fa/enable` — Verify TOTP and enable 2FA; returns 8 Argon2id-hashed single-use recovery codes.
- `POST /api/auth/2fa/disable` — Disable 2FA (requires password confirmation).
- `DELETE /api/auth/account` — Permanently delete account and cascade owned records.

## Users, Devices & Discovery (`/api/users`)
- `PATCH /api/users/me/profile` — Update display name, username, bio.
- `POST /api/users/me/avatar` — Upload validated avatar image.
- `PATCH /api/users/me/privacy` — Update last seen, online status, photo, read receipts, typing, DM scope.
- `PATCH /api/users/me/notifications` — Update notification preferences.
- `GET /api/users/search?q=` — Search users by username, display name, or unique `BRY-XXXXXXXX` ID.
- `GET /api/users/me/devices` & `DELETE /api/users/me/devices/:deviceId` — List and revoke devices.
- `GET /api/users/me/login-history` — Recent authentication attempts.
- `GET/POST/DELETE /api/users/contacts` & `POST /api/users/contacts/sync` — Contact management & consent-based sync.
- `GET/POST/DELETE /api/users/blocks` — Block/unblock users.
- `POST /api/users/reports` — Submit metadata-only abuse report.

## E2EE Keys (`/api/keys`)
- `POST /api/keys/bundle` — Upload PUBLIC Signal identity key, signed pre-key, and one-time pre-keys for current device.
- `GET /api/keys/stock` — Check remaining unconsumed one-time pre-keys.
- `GET /api/keys/user/:userId/bundles?consume=true|false` — Fetch peer pre-key bundles (atomically consumes OPK when `consume=true`).
- `PUT /api/keys/backup` & `GET /api/keys/backup` — Save/fetch user-controlled PBKDF2+AES-256-GCM encrypted key backup.

## Conversations & Messaging (`/api/conversations`)
- `GET /api/conversations` — List conversations with unread counts, presence, and latest encrypted envelope.
- `POST /api/conversations/direct` — Get or create a 1:1 conversation (enforces blocks & privacy scope).
- `POST /api/conversations/groups` — Create group with roles & invite link.
- `PATCH /api/conversations/:id` — Update group title, description, announcement, posting permissions.
- `PATCH /api/conversations/:id/preferences` — Pin, archive, or mute conversation.
- `POST /api/conversations/:id/members` — Add members.
- `PATCH /api/conversations/:id/members/:userId/role` — Update role (`ADMIN`/`MODERATOR`/`MEMBER`).
- `DELETE /api/conversations/:id/members/:userId` — Remove member / leave group (triggers Sender Key rotation signal).
- `POST /api/conversations/:id/invite/rotate` — Rotate or revoke invite link.
- `POST /api/conversations/join/:inviteCode` — Join group via invite link.
- `GET /api/conversations/:id/messages?beforeSeq=&limit=` — Paginated encrypted history.
- `POST /api/conversations/:id/messages` — Idempotent encrypted message creation.
- `PATCH /api/conversations/:id/messages/:messageId` — Edit sender's encrypted message.
- `DELETE /api/conversations/:id/messages/:messageId?scope=me|all` — Delete for self or everyone.
- `POST /api/conversations/:id/messages/:messageId/reactions` — Toggle emoji reaction.
- `POST /api/conversations/:id/read` — Mark read & emit read receipt (if enabled).

## Media, Calls, Notifications & Admin
- `POST /api/media/upload` / `GET /api/media/:attachmentId` / `GET /api/media/conversation/:id`
- `GET /api/calls/ice-config` / `GET /api/calls/history` / `POST /api/calls/sfu-token`
- `GET /api/notifications/vapid-public-key` / `POST /api/notifications/subscribe` / `GET /api/notifications` / `POST /api/notifications/read-all`
- `GET /api/admin/overview` / `GET /api/admin/users` / `PATCH /api/admin/users/:id/suspend` / `GET /api/admin/reports` / `PATCH /api/admin/reports/:id` / `GET /api/admin/security-logs`

## Socket.IO Events
Client → Server: `conversation:join`, `message:send`, `message:delivered`, `typing:start`, `typing:stop`, `call:invite`, `call:offer`, `call:answer`, `call:ice-candidate`, `call:reject`, `call:hangup`, `call:group:join`, `call:group:leave`.
Server → Client: `message:new`, `message:edited`, `message:deleted`, `message:reaction`, `message:receipt`, `typing:update`, `presence:update`, `conversation:created`, `group:updated`, `call:incoming`, `call:offer`, `call:answer`, `call:ice-candidate`, `call:ended`, `device:revoked`, `account:suspended`.
