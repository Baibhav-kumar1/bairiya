import http from 'node:http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { initCache, getCache } from './lib/cache.js';
import { prisma } from './lib/prisma.js';
import { createApp } from './app.js';
import { initSocketServer } from './realtime/socket.js';

async function bootstrap() {
  await initCache();

  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `Bairiya server listening on http://localhost:${env.PORT}`);
  });

  // Periodic security hygiene cleanup (expired messages, OTPs, and revoked/expired sessions)
  const cleanupTimer = setInterval(async () => {
    const now = new Date();
    await prisma.message.deleteMany({ where: { expiresAt: { lte: now } } }).catch(() => {});
    await prisma.otpCode.deleteMany({ where: { expiresAt: { lte: new Date(now.getTime() - 24 * 3600 * 1000) } } }).catch(() => {});
    await prisma.session.deleteMany({ where: { expiresAt: { lte: now } } }).catch(() => {});
  }, 10 * 60 * 1000);
  cleanupTimer.unref();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down Bairiya server gracefully...');
    clearInterval(cleanupTimer);
    server.close();
    await getCache().disconnect().catch(() => {});
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Failed to start Bairiya server');
  process.exit(1);
});
