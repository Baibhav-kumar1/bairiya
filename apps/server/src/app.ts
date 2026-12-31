import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { allowedOrigins, env } from './config/env.js';
import { globalLimiter, adminLimiter, noStore, errorHandler } from './middleware/auth.js';
import { authRouter } from './modules/auth/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { keysRouter } from './modules/keys/routes.js';
import { conversationsRouter } from './modules/conversations/routes.js';
import { mediaRouter } from './modules/media/routes.js';
import { callsRouter } from './modules/calls/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { prisma } from './lib/prisma.js';
import { getCache } from './lib/cache.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      dnsPrefetchControl: { allow: false },
      hsts: env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      contentSecurityPolicy:
        env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
                fontSrc: ["'self'", 'https://fonts.gstatic.com'],
                imgSrc: ["'self'", 'data:', 'blob:'],
                mediaSrc: ["'self'", 'blob:'],
                connectSrc: ["'self'", 'wss:', 'https:'],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
              },
            }
          : false,
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    next();
  });

  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        return cb(new Error('CORS origin not allowed'));
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use('/api', globalLimiter);

  app.get('/api/health', async (_req, res) => {
    let db = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      db = 'degraded';
    }
    const cache = await getCache().healthCheck();
    res.json({
      service: 'bairiya-server',
      status: db === 'ok' ? 'ok' : 'degraded',
      db,
      cache,
      e2eeProtocol: 'Signal X3DH + Double Ratchet (1:1) & Ratcheted Sender Keys (Groups)',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', noStore, authRouter);
  app.use('/api/users', noStore, usersRouter);
  app.use('/api/keys', noStore, keysRouter);
  app.use('/api/conversations', noStore, conversationsRouter);
  app.use('/api/media', noStore, mediaRouter);
  app.use('/api/calls', noStore, callsRouter);
  app.use('/api/notifications', noStore, notificationsRouter);
  app.use('/api/admin', noStore, adminLimiter, adminRouter);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use(errorHandler);
  return app;
}
