import { Router } from 'express';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';

export const callsRouter = Router();
callsRouter.use(requireAuth);

export function getIceServers() {
  const servers: { urls: string | string[]; username?: string; credential?: string }[] = [];
  const stunList = env.STUN_URLS.split(',').map((u) => u.trim()).filter(Boolean);
  if (stunList.length > 0) {
    servers.push({ urls: stunList });
  }
  if (env.TURN_URLS) {
    const turnList = env.TURN_URLS.split(',').map((u) => u.trim()).filter(Boolean);
    if (turnList.length > 0) {
      servers.push({
        urls: turnList,
        username: env.TURN_USERNAME || undefined,
        credential: env.TURN_CREDENTIAL || undefined,
      });
    }
  }
  return servers;
}

// GET /api/calls/ice-config — STUN/TURN & SFU configuration for WebRTC clients
callsRouter.get('/ice-config', (_req, res) => {
  res.json({
    iceServers: getIceServers(),
    turnConfigured: Boolean(env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL),
    sfu: {
      provider: env.SFU_PROVIDER,
      configured: env.SFU_PROVIDER !== 'mesh' && Boolean(env.SFU_URL),
      url: env.SFU_PROVIDER !== 'mesh' ? env.SFU_URL : null,
    },
  });
});

// GET /api/calls/history — Authenticated user's call history
callsRouter.get('/history', async (req, res, next) => {
  try {
    const calls = await prisma.callLog.findMany({
      where: {
        OR: [
          { initiatorId: req.auth!.userId },
          { participants: { some: { userId: req.auth!.userId } } },
          { conversation: { members: { some: { userId: req.auth!.userId, leftAt: null } } } },
        ],
      },
      orderBy: { startedAt: 'desc' },
      take: 60,
      include: {
        initiator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        conversation: {
          select: {
            id: true,
            type: true,
            title: true,
            members: {
              where: { leftAt: null },
              select: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
            },
          },
        },
        participants: {
          include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
        },
      },
    });
    res.json({ calls });
  } catch (err) {
    next(err);
  }
});

// POST /api/calls/sfu-token — Integration stub for LiveKit/mediasoup SFU token minting
callsRouter.post('/sfu-token', async (req, res) => {
  const roomName = String(req.body?.conversationId ?? '');
  if (!roomName) {
    res.status(400).json({ error: 'conversationId is required' });
    return;
  }
  if (env.SFU_PROVIDER === 'mesh' || !env.SFU_URL || !env.SFU_API_KEY || !env.SFU_API_SECRET) {
    res.json({
      provider: 'mesh',
      message: 'Running in WebRTC mesh mode. Configure SFU_PROVIDER=livekit or mediasoup for large-scale group calls.',
    });
    return;
  }
  // When LiveKit/mediasoup credentials are provided, mint signed room token here
  res.json({
    provider: env.SFU_PROVIDER,
    url: env.SFU_URL,
    roomName,
    identity: req.auth!.userId,
    configured: true,
  });
});
