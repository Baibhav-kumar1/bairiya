import { Router } from 'express';
import { prisma } from '../../lib/prisma.js';
import { getCache } from '../../lib/cache.js';
import { getStorageHealth } from '../../lib/storage.js';
import { env } from '../../config/env.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { logAudit } from '../audit.js';
import { emitToUser } from '../../realtime/socket.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('ADMIN', 'MODERATOR'));

/**
 * SECURITY INVARIANT:
 * None of these admin endpoints return encrypted message payloads, envelopes,
 * private keys, or backup blobs. Admins only access permitted platform metadata.
 */

// GET /api/admin/overview — Platform analytics & health
adminRouter.get('/overview', async (_req, res, next) => {
  try {
    const cache = getCache();
    const [
      totalUsers,
      suspendedUsers,
      totalGroups,
      totalDirectChats,
      totalMessagesMetadata,
      openReports,
      totalCalls,
      missedCalls,
      attachmentStats,
      recentUsers7d,
      onlineUsers,
      storage,
      cacheHealth,
    ] = await Promise.all([
      prisma.user.count({ where: { deletedAt: null } }),
      prisma.user.count({ where: { isSuspended: true } }),
      prisma.conversation.count({ where: { type: 'GROUP' } }),
      prisma.conversation.count({ where: { type: 'DIRECT' } }),
      prisma.message.count(),
      prisma.report.count({ where: { status: { in: ['OPEN', 'REVIEWING'] } } }),
      prisma.callLog.count(),
      prisma.callLog.count({ where: { status: 'MISSED' } }),
      prisma.encryptedAttachment.aggregate({ _sum: { sizeBytes: true }, _count: true }),
      prisma.user.count({ where: { createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } } }),
      cache.getOnlineUsers(),
      getStorageHealth(),
      cache.healthCheck(),
    ]);

    let dbStatus: 'ok' | 'degraded' = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      dbStatus = 'degraded';
    }

    // Build 7-day metadata activity trend (counts only — zero message content)
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - i);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      const [messagesCount, usersCount] = await Promise.all([
        prisma.message.count({ where: { createdAt: { gte: start, lt: end } } }),
        prisma.user.count({ where: { createdAt: { gte: start, lt: end } } }),
      ]);
      days.push({
        date: start.toISOString().slice(5, 10),
        messages: messagesCount,
        signups: usersCount,
      });
    }

    res.json({
      stats: {
        totalUsers,
        onlineNow: onlineUsers.length,
        suspendedUsers,
        newUsers7d: recentUsers7d,
        totalGroups,
        totalDirectChats,
        totalMessagesMetadata,
        openReports,
        totalCalls,
        missedCalls,
        encryptedAttachmentCount: attachmentStats._count,
        encryptedAttachmentBytes: attachmentStats._sum.sizeBytes ?? 0,
      },
      activityTrend: days,
      health: {
        database: { status: dbStatus, engine: 'postgresql' },
        cache: cacheHealth,
        storage,
        calls: {
          sfuProvider: env.SFU_PROVIDER,
          turnConfigured: Boolean(env.TURN_URLS),
          stunCount: env.STUN_URLS.split(',').filter(Boolean).length,
        },
        process: {
          uptimeSec: Math.floor(process.uptime()),
          memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          nodeVersion: process.version,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users
adminRouter.get('/users', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    const users = await prisma.user.findMany({
      where: q
        ? {
            OR: [
              { username: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { uniqueCode: { equals: q.toUpperCase() } },
              { displayName: { contains: q, mode: 'insensitive' } },
            ],
          }
        : undefined,
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        uniqueCode: true,
        email: true,
        username: true,
        displayName: true,
        role: true,
        isSuspended: true,
        suspendedReason: true,
        emailVerified: true,
        twoFactorEnabled: true,
        failedLoginAttempts: true,
        lastSeenAt: true,
        createdAt: true,
        _count: {
          select: { reportsAgainst: true, devices: true, sentMessages: true },
        },
      },
    });
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/users/:id/suspend
adminRouter.patch('/users/:id/suspend', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const suspend = Boolean(req.body?.suspend);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 300) : null;

    const targetId = String(req.params.id);
    if (targetId === req.auth!.userId) {
      res.status(400).json({ error: 'You cannot suspend your own admin account.' });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: targetId },
      data: {
        isSuspended: suspend,
        suspendedReason: suspend ? reason || 'Policy violation' : null,
        suspendedAt: suspend ? new Date() : null,
      },
      select: { id: true, username: true, isSuspended: true, suspendedReason: true },
    });

    if (suspend) {
      await prisma.session.updateMany({ where: { userId: targetId, revokedAt: null }, data: { revokedAt: new Date() } });
      emitToUser(targetId, 'account:suspended', { reason: updated.suspendedReason });
    }

    await logAudit({
      actorId: req.auth!.userId,
      action: suspend ? 'USER_SUSPENDED' : 'USER_UNSUSPENDED',
      targetType: 'USER',
      targetId,
      metadata: { reason },
      ipAddress: req.ip,
    });

    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/reports (metadata only!)
adminRouter.get('/reports', async (_req, res, next) => {
  try {
    const reports = await prisma.report.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        reporter: { select: { id: true, username: true, uniqueCode: true } },
        reportedUser: { select: { id: true, username: true, uniqueCode: true, isSuspended: true } },
        reportedConversation: { select: { id: true, type: true, title: true } },
        resolvedBy: { select: { id: true, username: true } },
      },
    });
    res.json({ reports });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/reports/:id
adminRouter.patch('/reports/:id', async (req, res, next) => {
  try {
    const status = String(req.body?.status ?? '');
    if (!['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const resolutionNote = typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote.slice(0, 500) : null;

    const updated = await prisma.report.update({
      where: { id: req.params.id },
      data: {
        status: status as 'OPEN' | 'REVIEWING' | 'RESOLVED' | 'DISMISSED',
        resolvedById: req.auth!.userId,
        resolutionNote,
      },
    });

    await logAudit({
      actorId: req.auth!.userId,
      action: 'REPORT_UPDATED',
      targetType: 'REPORT',
      targetId: updated.id,
      metadata: { status, resolutionNote },
      ipAddress: req.ip,
    });

    res.json({ report: updated });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/security-logs
adminRouter.get('/security-logs', async (_req, res, next) => {
  try {
    const [securityEvents, auditLogs] = await Promise.all([
      prisma.securityEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { user: { select: { username: true, uniqueCode: true } } },
      }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { actor: { select: { username: true, uniqueCode: true } } },
      }),
    ]);
    res.json({ securityEvents, auditLogs });
  } catch (err) {
    next(err);
  }
});
