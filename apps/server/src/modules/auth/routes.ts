import { Router, type Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import {
  registerSchema,
  loginSchema,
  otpRequestSchema,
  otpVerifySchema,
  passwordResetConfirmSchema,
} from '@bairiya/shared';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import {
  hashPassword,
  verifyPassword,
  sha256Hex,
  generateSecureToken,
  generateNumericOtp,
  generateUniqueUserCode,
  encryptServerSecret,
  decryptServerSecret,
  generateRecoveryCodes,
} from '../../lib/crypto.js';
import { dispatchOtp } from '../../lib/mailer.js';
import {
  signAccessToken,
  requireAuth,
  authLimiter,
  otpLimiter,
  verifyCsrfIfCookiePresent,
} from '../../middleware/auth.js';
import { logAudit, logSecurityEvent } from '../audit.js';

export const authRouter = Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const REFRESH_COOKIE = 'bairiya_refresh';
const CSRF_COOKIE = 'bairiya_csrf';

const googleClient = env.GOOGLE_CLIENT_ID ? new OAuth2Client(env.GOOGLE_CLIENT_ID) : null;

function setAuthCookies(res: Response, refreshToken: string) {
  const csrfToken = generateSecureToken(24);
  const maxAge = env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000;
  const secure = env.COOKIE_SAME_SITE === 'none' ? true : env.COOKIE_SECURE;
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: env.COOKIE_SAME_SITE,
    secure,
    path: '/api/auth',
    maxAge,
  });
  res.cookie(CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    sameSite: env.COOKIE_SAME_SITE,
    secure,
    path: '/',
    maxAge,
  });
  return csrfToken;
}

function clearAuthCookies(res: Response) {
  const secure = env.COOKIE_SAME_SITE === 'none' ? true : env.COOKIE_SECURE;
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth', sameSite: env.COOKIE_SAME_SITE, secure });
  res.clearCookie(CSRF_COOKIE, { path: '/', sameSite: env.COOKIE_SAME_SITE, secure });
}

function sanitizeUser(u: {
  id: string;
  uniqueCode: string;
  email: string;
  phone: string | null;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  role: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  onboardingComplete: boolean;
  twoFactorEnabled: boolean;
  showLastSeen: string;
  showOnlineStatus: string;
  showProfilePhoto: string;
  readReceiptsEnabled: boolean;
  typingIndicatorsEnabled: boolean;
  allowDirectMessagesFrom: string;
  allowGroupInvitesFrom: string;
  pushEnabled: boolean;
  soundEnabled: boolean;
  showMessagePreview: boolean;
  callNotifications: boolean;
  groupMentionsOnly: boolean;
  desktopNotifications: boolean;
  createdAt: Date;
}) {
  return {
    id: u.id,
    uniqueCode: u.uniqueCode,
    email: u.email,
    phone: u.phone,
    username: u.username,
    displayName: u.displayName,
    bio: u.bio ?? '',
    avatarUrl: u.avatarUrl,
    role: u.role,
    emailVerified: u.emailVerified,
    phoneVerified: u.phoneVerified,
    onboardingComplete: u.onboardingComplete,
    twoFactorEnabled: u.twoFactorEnabled,
    privacy: {
      showLastSeen: u.showLastSeen,
      showOnlineStatus: u.showOnlineStatus,
      showProfilePhoto: u.showProfilePhoto,
      readReceiptsEnabled: u.readReceiptsEnabled,
      typingIndicatorsEnabled: u.typingIndicatorsEnabled,
      allowDirectMessagesFrom: u.allowDirectMessagesFrom,
      allowGroupInvitesFrom: u.allowGroupInvitesFrom,
    },
    notifications: {
      pushEnabled: u.pushEnabled,
      soundEnabled: u.soundEnabled,
      showMessagePreview: u.showMessagePreview,
      callNotifications: u.callNotifications,
      groupMentionsOnly: u.groupMentionsOnly,
      desktopNotifications: u.desktopNotifications,
    },
    createdAt: u.createdAt.toISOString(),
  };
}

async function createSessionForUser(params: {
  userId: string;
  role: 'USER' | 'MODERATOR' | 'ADMIN';
  username: string;
  deviceName?: string;
  platform?: string;
  userAgent?: string;
  ipAddress?: string;
}) {
  const device = await prisma.device.create({
    data: {
      userId: params.userId,
      deviceName: params.deviceName || 'Web Browser',
      platform: params.platform || 'web',
      userAgent: params.userAgent?.slice(0, 300),
    },
  });

  const refreshToken = generateSecureToken(48);
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000);

  const session = await prisma.session.create({
    data: {
      userId: params.userId,
      deviceId: device.id,
      refreshTokenHash: sha256Hex(refreshToken),
      ipAddress: params.ipAddress,
      userAgent: params.userAgent?.slice(0, 300),
      expiresAt,
    },
  });

  const accessToken = signAccessToken({
    userId: params.userId,
    deviceId: device.id,
    sessionId: session.id,
    role: params.role,
    username: params.username,
  });

  return { device, session, refreshToken, accessToken };
}

authRouter.get('/providers', (_req, res) => {
  res.json({
    googleEnabled: Boolean(env.GOOGLE_CLIENT_ID),
    googleClientId: env.GOOGLE_CLIENT_ID || null,
    otpDevPreview: env.NODE_ENV !== 'production' && env.DEV_EXPOSE_OTP,
  });
});

// POST /api/auth/register
authRouter.post('/register', authLimiter, async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input', issues: parsed.error.issues });
      return;
    }

    const { email, phone, username, displayName, password, deviceName, platform } = parsed.data;
    const cleanPhone = phone ? phone.trim() : null;

    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { email },
          { username },
          ...(cleanPhone ? [{ phone: cleanPhone }] : []),
        ],
      },
      select: { email: true, username: true, phone: true },
    });

    if (existing) {
      if (existing.email === email) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      if (existing.username === username) {
        res.status(409).json({ error: 'This username is already taken.' });
        return;
      }
      if (cleanPhone && existing.phone === cleanPhone) {
        res.status(409).json({ error: 'This phone number is already registered.' });
        return;
      }
    }

    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: {
        uniqueCode: generateUniqueUserCode(),
        email,
        phone: cleanPhone,
        username,
        displayName,
        passwordHash,
        role: 'USER',
      },
    });

    // Issue email verification OTP asynchronously in production so SMTP latency never blocks signup
    const code = generateNumericOtp(6);
    await prisma.otpCode.create({
      data: {
        target: email,
        channel: 'EMAIL',
        purpose: 'VERIFY_EMAIL',
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const devOtpCode =
      env.NODE_ENV !== 'production' && env.DEV_EXPOSE_OTP
        ? (await dispatchOtp(email, 'EMAIL', 'VERIFY_EMAIL', code)).devCode
        : (void dispatchOtp(email, 'EMAIL', 'VERIFY_EMAIL', code).catch(() => {}), undefined);

    const { device, refreshToken, accessToken } = await createSessionForUser({
      userId: user.id,
      role: user.role,
      username: user.username,
      deviceName,
      platform,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });

    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        deviceId: device.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']?.slice(0, 300),
        success: true,
        reason: 'REGISTER',
      },
    });

    await logSecurityEvent({
      userId: user.id,
      severity: 'INFO',
      eventType: 'USER_REGISTERED',
      ipAddress: req.ip,
      details: { deviceId: device.id },
    });

    const csrfToken = setAuthCookies(res, refreshToken);
    res.status(201).json({
      accessToken,
      csrfToken,
      deviceId: device.id,
      user: sanitizeUser(user),
      otpSent: true,
      ...(devOtpCode ? { devOtpCode } : {}),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
      return;
    }

    const { identifier, password, totpCode, recoveryCode, deviceName, platform } = parsed.data;
    const normalized = identifier.toLowerCase();

    const user = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        OR: [{ email: normalized }, { username: normalized }, { phone: identifier }],
      },
    });

    if (!user || !user.passwordHash) {
      await logSecurityEvent({
        severity: 'INFO',
        eventType: 'LOGIN_FAILED_UNKNOWN_USER',
        ipAddress: req.ip,
      });
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    if (user.isSuspended) {
      res.status(403).json({ error: `Account suspended${user.suspendedReason ? `: ${user.suspendedReason}` : '.'}` });
      return;
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const waitMin = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      res.status(429).json({ error: `Account temporarily locked due to failed attempts. Try again in ${waitMin} min.` });
      return;
    }

    const validPassword = await verifyPassword(user.passwordHash, password);
    if (!validPassword) {
      const attempts = user.failedLoginAttempts + 1;
      const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_DURATION_MS) : null;
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: attempts, lockedUntil },
      });
      await prisma.loginHistory.create({
        data: {
          userId: user.id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']?.slice(0, 300),
          success: false,
          reason: lockedUntil ? 'LOCKED_BRUTE_FORCE' : 'INVALID_PASSWORD',
        },
      });
      await logSecurityEvent({
        userId: user.id,
        severity: lockedUntil ? 'CRITICAL' : 'WARN',
        eventType: lockedUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED_PASSWORD',
        ipAddress: req.ip,
        details: { attempts },
      });
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    // 2FA enforcement
    if (user.twoFactorEnabled && user.twoFactorSecretEnc) {
      if (!totpCode && !recoveryCode) {
        res.status(200).json({ requires2FA: true });
        return;
      }

      let verified2FA = false;
      if (totpCode) {
        const secretBase32 = decryptServerSecret(user.twoFactorSecretEnc);
        const totp = new OTPAuth.TOTP({
          issuer: 'Bairiya',
          label: user.username,
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
          secret: OTPAuth.Secret.fromBase32(secretBase32),
        });
        verified2FA = totp.validate({ token: totpCode, window: 1 }) !== null;
      } else if (recoveryCode) {
        const normalizedCode = recoveryCode.trim().toUpperCase();
        for (let i = 0; i < user.recoveryCodesHash.length; i++) {
          const match = await verifyPassword(user.recoveryCodesHash[i], normalizedCode);
          if (match) {
            const updatedCodes = user.recoveryCodesHash.filter((_, idx) => idx !== i);
            await prisma.user.update({
              where: { id: user.id },
              data: { recoveryCodesHash: updatedCodes },
            });
            verified2FA = true;
            await logSecurityEvent({
              userId: user.id,
              severity: 'WARN',
              eventType: '2FA_RECOVERY_CODE_USED',
              ipAddress: req.ip,
            });
            break;
          }
        }
      }

      if (!verified2FA) {
        await prisma.loginHistory.create({
          data: {
            userId: user.id,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']?.slice(0, 300),
            success: false,
            reason: 'INVALID_2FA',
          },
        });
        res.status(401).json({ error: 'Invalid two-factor authentication code.' });
        return;
      }
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastSeenAt: new Date() },
    });

    const { device, refreshToken, accessToken } = await createSessionForUser({
      userId: user.id,
      role: user.role,
      username: user.username,
      deviceName,
      platform,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });

    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        deviceId: device.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']?.slice(0, 300),
        success: true,
        reason: 'PASSWORD_LOGIN',
      },
    });

    const csrfToken = setAuthCookies(res, refreshToken);
    res.json({
      accessToken,
      csrfToken,
      deviceId: device.id,
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/google
authRouter.post('/google', authLimiter, async (req, res, next) => {
  try {
    if (!googleClient || !env.GOOGLE_CLIENT_ID) {
      res.status(503).json({
        error: 'Google Sign-In is not configured yet. Set GOOGLE_CLIENT_ID in the server environment.',
      });
      return;
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken : '';
    if (!idToken) {
      res.status(400).json({ error: 'Google ID token is required.' });
      return;
    }

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) {
      res.status(401).json({ error: 'Invalid Google identity token.' });
      return;
    }

    let user = await prisma.user.findFirst({
      where: {
        OR: [{ googleSub: payload.sub }, { email: payload.email.toLowerCase() }],
      },
    });

    if (user?.isSuspended || user?.deletedAt) {
      res.status(403).json({ error: 'Account unavailable or suspended.' });
      return;
    }

    if (!user) {
      const baseUsername = (payload.email.split('@')[0] || 'user')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .slice(0, 18);
      const uniqueSuffix = Math.floor(1000 + Math.random() * 8999);
      user = await prisma.user.create({
        data: {
          uniqueCode: generateUniqueUserCode(),
          email: payload.email.toLowerCase(),
          username: `${baseUsername}_${uniqueSuffix}`.slice(0, 24),
          displayName: payload.name || baseUsername,
          avatarUrl: payload.picture || null,
          googleSub: payload.sub,
          emailVerified: Boolean(payload.email_verified),
        },
      });
    } else if (!user.googleSub) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { googleSub: payload.sub, emailVerified: true },
      });
    }

    const { device, refreshToken, accessToken } = await createSessionForUser({
      userId: user.id,
      role: user.role,
      username: user.username,
      deviceName: req.body?.deviceName || 'Web Browser (Google)',
      platform: req.body?.platform || 'web',
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });

    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        deviceId: device.id,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']?.slice(0, 300),
        success: true,
        reason: 'GOOGLE_OAUTH',
      },
    });

    const csrfToken = setAuthCookies(res, refreshToken);
    res.json({ accessToken, csrfToken, deviceId: device.id, user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/refresh (with token rotation + reuse detection)
authRouter.post('/refresh', verifyCsrfIfCookiePresent, async (req, res, next) => {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE];
    if (!rawToken) {
      res.status(401).json({ error: 'No refresh token' });
      return;
    }

    const tokenHash = sha256Hex(rawToken);
    const existing = await prisma.session.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: { user: true, device: true },
    });

    if (!existing) {
      clearAuthCookies(res);
      res.status(401).json({ error: 'Invalid refresh token' });
      return;
    }

    if (existing.revokedAt || existing.device.isRevoked || existing.expiresAt < new Date()) {
      if (existing.revokedAt) {
        // Possible refresh token replay — revoke all sessions on this device
        await prisma.session.updateMany({
          where: { deviceId: existing.deviceId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await logSecurityEvent({
          userId: existing.userId,
          severity: 'CRITICAL',
          eventType: 'REFRESH_TOKEN_REUSE_DETECTED',
          ipAddress: req.ip,
          details: { deviceId: existing.deviceId },
        });
      }
      clearAuthCookies(res);
      res.status(401).json({ error: 'Session revoked or expired' });
      return;
    }

    if (existing.user.isSuspended || existing.user.deletedAt) {
      clearAuthCookies(res);
      res.status(403).json({ error: 'Account unavailable' });
      return;
    }

    // Rotate refresh token atomically
    const newRefreshToken = generateSecureToken(48);
    const newExpiresAt = new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000);

    await prisma.$transaction([
      prisma.session.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      }),
      prisma.device.update({
        where: { id: existing.deviceId },
        data: { lastActiveAt: new Date() },
      }),
    ]);

    const nextSession = await prisma.session.create({
      data: {
        userId: existing.userId,
        deviceId: existing.deviceId,
        refreshTokenHash: sha256Hex(newRefreshToken),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent']?.slice(0, 300),
        expiresAt: newExpiresAt,
      },
    });

    const accessToken = signAccessToken({
      userId: existing.userId,
      deviceId: existing.deviceId,
      sessionId: nextSession.id,
      role: existing.user.role,
      username: existing.user.username,
    });

    const csrfToken = setAuthCookies(res, newRefreshToken);
    res.json({
      accessToken,
      csrfToken,
      deviceId: existing.deviceId,
      user: sanitizeUser(existing.user),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout
authRouter.post('/logout', verifyCsrfIfCookiePresent, async (req, res, next) => {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE];
    if (rawToken) {
      await prisma.session.updateMany({
        where: { refreshTokenHash: sha256Hex(rawToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearAuthCookies(res);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ user: sanitizeUser(user), deviceId: req.auth!.deviceId });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/otp/request
authRouter.post('/otp/request', otpLimiter, async (req, res, next) => {
  try {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const { target, channel, purpose } = parsed.data;
    const normalizedTarget = channel === 'EMAIL' ? target.toLowerCase() : target;

    // Invalidate prior active OTPs for same target & purpose
    await prisma.otpCode.updateMany({
      where: { target: normalizedTarget, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const code = generateNumericOtp(6);
    await prisma.otpCode.create({
      data: {
        target: normalizedTarget,
        channel,
        purpose,
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });

    // HTTPS APIs (Brevo/Resend) respond in ~300ms so await directly for clear delivery diagnostics
    if (env.BREVO_API_KEY || env.RESEND_API_KEY || (env.NODE_ENV !== 'production' && env.DEV_EXPOSE_OTP)) {
      const dispatch = await dispatchOtp(normalizedTarget, channel, purpose, code);
      if (!dispatch.delivered) {
        res.status(502).json({
          error: 'Email delivery failed. Check Brevo/Resend API key and verified sender email on Render.',
          provider: dispatch.provider,
        });
        return;
      }
      res.json({
        success: true,
        message: 'Verification code sent to your email.',
        provider: dispatch.provider,
        ...(dispatch.devCode ? { devOtpCode: dispatch.devCode } : {}),
      });
      return;
    }

    // Dispatch in background so slow/blocked SMTP never hangs the HTTP request
    void dispatchOtp(normalizedTarget, channel, purpose, code).catch(() => {});
    res.json({
      success: true,
      message: 'If the account is eligible, a verification code has been dispatched.',
      provider: 'async',
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/otp/verify
authRouter.post('/otp/verify', otpLimiter, async (req, res, next) => {
  try {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const { target, channel, purpose, code } = parsed.data;
    const normalizedTarget = channel === 'EMAIL' ? target.toLowerCase() : target;

    const record = await prisma.otpCode.findFirst({
      where: {
        target: normalizedTarget,
        channel,
        purpose,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      res.status(400).json({ error: 'Verification code expired or not found.' });
      return;
    }

    if (record.attempts >= 5) {
      await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
      res.status(429).json({ error: 'Too many invalid attempts. Request a new code.' });
      return;
    }

    if (record.codeHash !== sha256Hex(code)) {
      await prisma.otpCode.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      res.status(400).json({ error: 'Invalid verification code.' });
      return;
    }

    await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });

    if (purpose === 'VERIFY_EMAIL') {
      await prisma.user.updateMany({ where: { email: normalizedTarget }, data: { emailVerified: true } });
    } else if (purpose === 'VERIFY_PHONE') {
      await prisma.user.updateMany({ where: { phone: normalizedTarget }, data: { phoneVerified: true } });
    }

    res.json({ verified: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/password-reset/confirm
authRouter.post('/password-reset/confirm', authLimiter, async (req, res, next) => {
  try {
    const parsed = passwordResetConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const { target, channel, code, newPassword } = parsed.data;
    const normalizedTarget = channel === 'EMAIL' ? target.toLowerCase() : target;

    const record = await prisma.otpCode.findFirst({
      where: {
        target: normalizedTarget,
        channel,
        purpose: 'RESET_PASSWORD',
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record || record.codeHash !== sha256Hex(code)) {
      if (record) {
        await prisma.otpCode.update({ where: { id: record.id }, data: { attempts: { increment: 1 } } });
      }
      res.status(400).json({ error: 'Invalid or expired reset code.' });
      return;
    }

    const user = await prisma.user.findFirst({
      where: channel === 'EMAIL' ? { email: normalizedTarget } : { phone: normalizedTarget },
    });
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const passwordHash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } }),
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null },
      }),
      // Revoke all existing sessions on password reset
      prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);

    await logSecurityEvent({
      userId: user.id,
      severity: 'WARN',
      eventType: 'PASSWORD_RESET_COMPLETED',
      ipAddress: req.ip,
    });

    res.json({ success: true, message: 'Password updated. All previous sessions were revoked.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/2fa/setup
authRouter.post('/2fa/setup', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: 'Bairiya',
      label: user.email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });
    const otpauthUrl = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorSecretEnc: encryptServerSecret(secret.base32) },
    });

    res.json({ secretBase32: secret.base32, otpauthUrl, qrDataUrl });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/2fa/enable
authRouter.post('/2fa/enable', requireAuth, async (req, res, next) => {
  try {
    const code = String(req.body?.code ?? '').trim();
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Enter a 6-digit authenticator code.' });
      return;
    }
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user?.twoFactorSecretEnc) {
      res.status(400).json({ error: 'Start 2FA setup first.' });
      return;
    }
    const secretBase32 = decryptServerSecret(user.twoFactorSecretEnc);
    const totp = new OTPAuth.TOTP({
      issuer: 'Bairiya',
      label: user.email,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
    if (totp.validate({ token: code, window: 1 }) === null) {
      res.status(400).json({ error: 'Invalid code. Check your authenticator app clock.' });
      return;
    }

    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryCodesHash = await Promise.all(recoveryCodes.map((c) => hashPassword(c)));

    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorEnabled: true, recoveryCodesHash },
    });

    await logSecurityEvent({
      userId: user.id,
      severity: 'INFO',
      eventType: '2FA_ENABLED',
      ipAddress: req.ip,
    });

    res.json({ enabled: true, recoveryCodes });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/2fa/disable
authRouter.post('/2fa/disable', requireAuth, async (req, res, next) => {
  try {
    const password = String(req.body?.password ?? '');
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (user.passwordHash && !(await verifyPassword(user.passwordHash, password))) {
      res.status(401).json({ error: 'Incorrect password.' });
      return;
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorEnabled: false, twoFactorSecretEnc: null, recoveryCodesHash: [] },
    });
    await logSecurityEvent({
      userId: user.id,
      severity: 'WARN',
      eventType: '2FA_DISABLED',
      ipAddress: req.ip,
    });
    res.json({ enabled: false });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/auth/account & POST /api/auth/account/delete (POST avoids proxy stripping DELETE bodies)
const handleDeleteAccount = async (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => {
  try {
    const password = String(req.body?.password ?? '');
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (user.passwordHash) {
      if (!password) {
        res.status(400).json({ error: 'Please enter your current password to delete your account.' });
        return;
      }
      if (!(await verifyPassword(user.passwordHash, password))) {
        res.status(401).json({ error: 'Incorrect password to confirm deletion.' });
        return;
      }
    }

    await logAudit({
      actorId: user.id,
      action: 'ACCOUNT_DELETED_SELF',
      targetType: 'USER',
      targetId: user.id,
      ipAddress: req.ip,
    });

    await prisma.user.delete({ where: { id: user.id } });
    clearAuthCookies(res);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
};

authRouter.delete('/account', requireAuth, handleDeleteAccount);
authRouter.post('/account/delete', requireAuth, handleDeleteAccount);
