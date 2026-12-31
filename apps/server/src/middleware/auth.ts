import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { timingSafeEqualStr } from '../lib/crypto.js';

export interface AuthContext {
  userId: string;
  deviceId: string;
  sessionId: string;
  role: 'USER' | 'MODERATOR' | 'ADMIN';
  username: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function signAccessToken(payload: AuthContext): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    issuer: 'bairiya',
    audience: 'bairiya-client',
  });
}

export function verifyAccessToken(token: string): AuthContext {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, {
    issuer: 'bairiya',
    audience: 'bairiya-client',
  }) as AuthContext;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const payload = verifyAccessToken(token);
    const session = await prisma.session.findUnique({
      where: { id: payload.sessionId },
      include: { user: { select: { isSuspended: true, deletedAt: true, role: true, username: true } }, device: { select: { isRevoked: true } } },
    });

    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      res.status(401).json({ error: 'Session expired or revoked' });
      return;
    }
    if (session.device.isRevoked) {
      res.status(401).json({ error: 'Device access revoked' });
      return;
    }
    if (session.user.deletedAt || session.user.isSuspended) {
      res.status(403).json({ error: 'Account unavailable or suspended' });
      return;
    }

    req.auth = {
      userId: session.userId,
      deviceId: session.deviceId,
      sessionId: session.id,
      role: session.user.role,
      username: session.user.username,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired access token' });
  }
}

export function requireRole(...roles: Array<'USER' | 'MODERATOR' | 'ADMIN'>) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

/**
 * CSRF protection for cookie-authenticated endpoints (refresh/logout).
 * Enforces matching double-submit CSRF cookie & X-CSRF-Token header when cookie is present.
 */
export function verifyCsrfIfCookiePresent(req: Request, res: Response, next: NextFunction) {
  const csrfCookie = typeof req.cookies?.bairiya_csrf === 'string' ? req.cookies.bairiya_csrf : '';
  if (!csrfCookie) {
    next();
    return;
  }
  const csrfHeader = typeof req.headers['x-csrf-token'] === 'string' ? req.headers['x-csrf-token'] : '';
  if (!csrfHeader || !timingSafeEqualStr(csrfHeader, csrfCookie)) {
    res.status(403).json({ error: 'Invalid CSRF token' });
    return;
  }
  next();
}

export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}

export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please slow down.' },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again shortly.' },
});

export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests. Please wait before retrying.' },
});

export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit exceeded.' },
});

export const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Admin API rate limit exceeded.' },
});

export const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Message rate limit exceeded. Please slow down.' },
});

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  logger.error({ err }, 'Unhandled API error');
  const message =
    env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err instanceof Error
        ? err.message
        : 'Internal server error';
  res.status(500).json({ error: message });
}
