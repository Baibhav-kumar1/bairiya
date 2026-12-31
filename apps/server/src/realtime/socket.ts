import { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { sendMessageSchema } from '@bairiya/shared';
import { allowedOrigins } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { getCache } from '../lib/cache.js';
import { logger } from '../lib/logger.js';
import { verifyAccessToken, type AuthContext } from '../middleware/auth.js';
import { persistAndDispatchMessage } from '../modules/conversations/routes.js';
import { sendPushNotification } from '../lib/push.js';

let ioInstance: SocketIOServer | null = null;

interface AuthedSocket extends Socket {
  data: {
    auth: AuthContext;
  };
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  ioInstance?.to(`user:${userId}`).emit(event, payload);
}

export function emitToDevice(deviceId: string, event: string, payload: unknown) {
  ioInstance?.to(`device:${deviceId}`).emit(event, payload);
}

export function emitToConversation(conversationId: string, event: string, payload: unknown) {
  ioInstance?.to(`conv:${conversationId}`).emit(event, payload);
}

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    maxHttpBufferSize: 5 * 1024 * 1024,
    pingInterval: 20000,
    pingTimeout: 25000,
  });

  const cache = getCache();
  const redisClients = cache.getRedisClients();
  if (redisClients) {
    io.adapter(createAdapter(redisClients.pub, redisClients.sub));
  }

  // Authenticated WebSocket handshake
  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        (socket.handshake.headers.authorization?.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7)
          : undefined);
      if (!token) return next(new Error('Authentication required'));

      const auth = verifyAccessToken(token);
      const session = await prisma.session.findUnique({
        where: { id: auth.sessionId },
        include: { device: { select: { isRevoked: true } }, user: { select: { isSuspended: true, deletedAt: true } } },
      });
      if (!session || session.revokedAt || session.device.isRevoked || session.user.isSuspended || session.user.deletedAt) {
        return next(new Error('Session invalid or revoked'));
      }
      socket.data.auth = auth;
      next();
    } catch {
      next(new Error('Invalid access token'));
    }
  });

  io.on('connection', async (rawSocket) => {
    const socket = rawSocket as AuthedSocket;
    const { userId, deviceId, username } = socket.data.auth;

    socket.join(`user:${userId}`);
    socket.join(`device:${deviceId}`);

    // Per-socket sliding-window rate limiter to mitigate WebSocket flood / DoS attacks
    const eventBuckets = new Map<string, number[]>();
    const allowSocketEvent = (eventName: string, limit: number, windowMs: number): boolean => {
      const now = Date.now();
      const prev = eventBuckets.get(eventName) ?? [];
      const fresh = prev.filter((ts) => now - ts < windowMs);
      if (fresh.length >= limit) {
        eventBuckets.set(eventName, fresh);
        return false;
      }
      fresh.push(now);
      eventBuckets.set(eventName, fresh);
      return true;
    };

    // Join all active conversation rooms
    const memberships = await prisma.conversationMember.findMany({
      where: { userId, leftAt: null },
      select: { conversationId: true },
    });
    for (const m of memberships) {
      socket.join(`conv:${m.conversationId}`);
    }

    await cache.setOnline(userId, socket.id);
    await prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => {});

    // Notify presence if privacy allows
    const userPref = await prisma.user.findUnique({
      where: { id: userId },
      select: { showOnlineStatus: true, typingIndicatorsEnabled: true },
    });
    if (userPref?.showOnlineStatus !== 'NOBODY') {
      io.emit('presence:update', { userId, isOnline: true, lastSeenAt: new Date().toISOString() });
    }

    socket.on('conversation:join', async (data: { conversationId?: string }) => {
      if (!data?.conversationId) return;
      const member = await prisma.conversationMember.findFirst({
        where: { conversationId: data.conversationId, userId, leftAt: null },
      });
      if (member) {
        socket.join(`conv:${data.conversationId}`);
      }
    });

    // Real-time idempotent encrypted message send
    socket.on('message:send', async (payload: unknown, ack?: (res: unknown) => void) => {
      if (!allowSocketEvent('message:send', 30, 10_000)) {
        ack?.({ ok: false, error: 'Sending messages too quickly. Please wait a moment.' });
        return;
      }
      try {
        const parsed = sendMessageSchema.safeParse(payload);
        if (!parsed.success) {
          ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid message payload' });
          return;
        }
        const result = await persistAndDispatchMessage({
          senderId: userId,
          senderDeviceId: deviceId,
          input: parsed.data,
        });
        ack?.({ ok: true, ...result });
      } catch (err: unknown) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to send message' });
      }
    });

    // Delivery acknowledgement
    socket.on('message:delivered', async (data: { conversationId: string; messageId: string }) => {
      if (!data?.conversationId || !data?.messageId) return;
      try {
        await prisma.messageReceipt.upsert({
          where: { messageId_userId: { messageId: data.messageId, userId } },
          update: {},
          create: { messageId: data.messageId, userId, status: 'DELIVERED' },
        });
        socket.to(`conv:${data.conversationId}`).emit('message:receipt', {
          conversationId: data.conversationId,
          messageId: data.messageId,
          userId,
          status: 'DELIVERED',
        });
      } catch {
        // ignore stale receipt
      }
    });

    // Typing indicators (respects privacy preference)
    socket.on('typing:start', (data: { conversationId: string }) => {
      if (!data?.conversationId || userPref?.typingIndicatorsEnabled === false) return;
      if (!allowSocketEvent('typing:start', 40, 10_000)) return;
      socket.to(`conv:${data.conversationId}`).emit('typing:update', {
        conversationId: data.conversationId,
        userId,
        username,
        isTyping: true,
      });
    });

    socket.on('typing:stop', (data: { conversationId: string }) => {
      if (!data?.conversationId) return;
      socket.to(`conv:${data.conversationId}`).emit('typing:update', {
        conversationId: data.conversationId,
        userId,
        username,
        isTyping: false,
      });
    });

    // ==========================
    // WebRTC Voice/Video Signaling
    // ==========================

    socket.on('call:invite', async (data: { conversationId: string; callType: 'VOICE' | 'VIDEO'; targetUserId?: string; isGroup?: boolean }, ack?: (res: unknown) => void) => {
      try {
        const conv = await prisma.conversation.findUnique({
          where: { id: data.conversationId },
          include: { members: { where: { leftAt: null } } },
        });
        if (!conv || !conv.members.some((m) => m.userId === userId)) {
          ack?.({ ok: false, error: 'Unauthorized conversation' });
          return;
        }

        const caller = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        });

        const callLog = await prisma.callLog.create({
          data: {
            conversationId: conv.id,
            initiatorId: userId,
            callType: data.callType,
            status: 'RINGING',
            isGroup: conv.type === 'GROUP',
            participants: { create: { userId } },
          },
        });

        const targets = conv.members.filter((m) => m.userId !== userId);
        for (const t of targets) {
          emitToUser(t.userId, 'call:incoming', {
            callId: callLog.id,
            conversationId: conv.id,
            conversationTitle: conv.title,
            callType: data.callType,
            isGroup: conv.type === 'GROUP',
            caller,
          });
          const online = await cache.isOnline(t.userId);
          if (!online) {
            await sendPushNotification(t.userId, {
              title: `Incoming ${data.callType.toLowerCase()} call`,
              body: `${caller?.displayName ?? 'Someone'} is calling you on Bairiya`,
              tag: `call-${callLog.id}`,
              url: `/app/c/${conv.id}`,
            });
          }
        }
        ack?.({ ok: true, callId: callLog.id });
      } catch (err) {
        logger.error({ err }, 'call:invite failed');
        ack?.({ ok: false, error: 'Failed to start call' });
      }
    });

    socket.on('call:ready', (data: { callId: string; targetUserId: string }) => {
      emitToUser(data.targetUserId, 'call:ready', {
        callId: data.callId,
        fromUserId: userId,
      });
    });

    socket.on('call:offer', (data: { callId: string; targetUserId: string; sdp: unknown }) => {
      emitToUser(data.targetUserId, 'call:offer', {
        callId: data.callId,
        fromUserId: userId,
        sdp: data.sdp,
      });
    });

    socket.on('call:answer', async (data: { callId: string; targetUserId: string; sdp: unknown }) => {
      await prisma.callLog.update({
        where: { id: data.callId },
        data: { status: 'ACTIVE', connectedAt: new Date() },
      }).catch(() => {});
      await prisma.callParticipant.upsert({
        where: { callLogId_userId: { callLogId: data.callId, userId } },
        update: { leftAt: null },
        create: { callLogId: data.callId, userId },
      }).catch(() => {});

      emitToUser(data.targetUserId, 'call:answer', {
        callId: data.callId,
        fromUserId: userId,
        sdp: data.sdp,
      });
    });

    socket.on('call:ice-candidate', (data: { callId: string; targetUserId: string; candidate: unknown }) => {
      emitToUser(data.targetUserId, 'call:ice-candidate', {
        callId: data.callId,
        fromUserId: userId,
        candidate: data.candidate,
      });
    });

    socket.on('call:reject', async (data: { callId: string; conversationId: string }) => {
      const log = await prisma.callLog.update({
        where: { id: data.callId },
        data: { status: 'REJECTED', endedAt: new Date() },
      }).catch(() => null);
      if (log) {
        emitToConversation(data.conversationId, 'call:ended', { callId: data.callId, reason: 'rejected', byUserId: userId });
      }
    });

    socket.on('call:hangup', async (data: { callId: string; conversationId: string; reason?: string }) => {
      const existing = await prisma.callLog.findUnique({ where: { id: data.callId } });
      if (existing && existing.status !== 'ENDED') {
        const now = new Date();
        const durationSec = existing.connectedAt
          ? Math.max(0, Math.floor((now.getTime() - existing.connectedAt.getTime()) / 1000))
          : 0;
        const nextStatus = existing.connectedAt ? 'ENDED' : 'MISSED';
        await prisma.callLog.update({
          where: { id: data.callId },
          data: { status: nextStatus, endedAt: now, durationSec },
        }).catch(() => {});

        if (nextStatus === 'MISSED') {
          const members = await prisma.conversationMember.findMany({
            where: { conversationId: data.conversationId, userId: { not: existing.initiatorId }, leftAt: null },
          });
          for (const m of members) {
            await prisma.notification.create({
              data: {
                userId: m.userId,
                type: 'MISSED_CALL',
                title: `Missed ${existing.callType.toLowerCase()} call`,
                bodyPreview: 'Open Bairiya to view your call log.',
                referenceId: data.conversationId,
              },
            });
          }
        }
      }
      emitToConversation(data.conversationId, 'call:ended', {
        callId: data.callId,
        reason: data.reason || 'hangup',
        byUserId: userId,
      });
    });

    // Group call mesh room join / leave / signal
    socket.on('call:group:join', (data: { callId: string; conversationId: string }) => {
      socket.join(`call:${data.callId}`);
      socket.to(`call:${data.callId}`).emit('call:group:peer-joined', { callId: data.callId, userId, username });
    });

    socket.on('call:group:leave', (data: { callId: string }) => {
      socket.leave(`call:${data.callId}`);
      socket.to(`call:${data.callId}`).emit('call:group:peer-left', { callId: data.callId, userId });
    });

    socket.on('disconnect', async () => {
      const wentOffline = await cache.setOffline(userId, socket.id);
      if (wentOffline) {
        const now = new Date();
        await prisma.user.update({ where: { id: userId }, data: { lastSeenAt: now } }).catch(() => {});
        const pref = await prisma.user.findUnique({ where: { id: userId }, select: { showOnlineStatus: true } });
        if (pref?.showOnlineStatus !== 'NOBODY') {
          io.emit('presence:update', { userId, isOnline: false, lastSeenAt: now.toISOString() });
        }
      }
    });
  });

  ioInstance = io;
  return io;
}
