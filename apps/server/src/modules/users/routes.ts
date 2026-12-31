import { Router } from 'express';
import multer from 'multer';
import {
  profileUpdateSchema,
  privacySettingsSchema,
  notificationSettingsSchema,
  reportSchema,
} from '@bairiya/shared';
import { prisma } from '../../lib/prisma.js';
import { getCache } from '../../lib/cache.js';
import { requireAuth, uploadLimiter } from '../../middleware/auth.js';
import { generateStorageKey, putEncryptedBlob, getEncryptedBlob, scanBufferForMalware } from '../../lib/storage.js';
import { logAudit, logSecurityEvent } from '../audit.js';
import { emitToDevice } from '../../realtime/socket.js';

export const usersRouter = Router();

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      cb(new Error('Only JPEG, PNG, WebP, or GIF images are allowed'));
      return;
    }
    cb(null, true);
  },
});

// Public unguessable UUID avatar image route (placed BEFORE requireAuth so <img> tags render cleanly!)
usersRouter.get('/avatar/*', async (req, res, next) => {
  try {
    const rawParam = (req.params as Record<string, string | string[]>)[0] ?? req.path.replace(/^\/avatar\//, '');
    const key = decodeURIComponent(Array.isArray(rawParam) ? rawParam.join('/') : rawParam).replace(/^\/+/, '');
    if (!key.startsWith('avatars/') || key.includes('..')) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const buf = await getEncryptedBlob(key);
    if (!buf) {
      res.status(404).json({ error: 'Avatar not found' });
      return;
    }
    let mime = 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50) mime = 'image/png';
    else if (buf[0] === 0x47 && buf[1] === 0x49) mime = 'image/gif';
    else if (buf[8] === 0x57 && buf[9] === 0x45) mime = 'image/webp';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

usersRouter.use(requireAuth);

// PATCH /api/users/me/profile
usersRouter.patch('/me/profile', async (req, res, next) => {
  try {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile data' });
      return;
    }

    if (parsed.data.username) {
      const taken = await prisma.user.findFirst({
        where: { username: parsed.data.username, NOT: { id: req.auth!.userId } },
      });
      if (taken) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
    }

    const updated = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: {
        ...parsed.data,
        onboardingComplete: true,
      },
      select: {
        id: true,
        uniqueCode: true,
        email: true,
        phone: true,
        username: true,
        displayName: true,
        bio: true,
        avatarUrl: true,
        role: true,
        onboardingComplete: true,
      },
    });

    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/users/me/avatar
usersRouter.post('/me/avatar', uploadLimiter, avatarUpload.single('avatar'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Avatar image is required.' });
      return;
    }
    const scan = await scanBufferForMalware(req.file.buffer);
    if (scan.status === 'QUARANTINED') {
      res.status(400).json({ error: 'File rejected by security scanner.' });
      return;
    }
    const key = generateStorageKey('avatars');
    await putEncryptedBlob(key, req.file.buffer);
    const avatarUrl = `/api/users/avatar/${key}`;
    await prisma.user.update({
      where: { id: req.auth!.userId },
      data: { avatarUrl },
    });
    res.json({ avatarUrl });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/users/me/privacy
usersRouter.patch('/me/privacy', async (req, res, next) => {
  try {
    const parsed = privacySettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid privacy settings' });
      return;
    }
    const updated = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: parsed.data,
      select: {
        showLastSeen: true,
        showOnlineStatus: true,
        showProfilePhoto: true,
        readReceiptsEnabled: true,
        typingIndicatorsEnabled: true,
        allowDirectMessagesFrom: true,
        allowGroupInvitesFrom: true,
      },
    });
    res.json({ privacy: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/users/me/notifications
usersRouter.patch('/me/notifications', async (req, res, next) => {
  try {
    const parsed = notificationSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid notification preferences' });
      return;
    }
    const updated = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: parsed.data,
      select: {
        pushEnabled: true,
        soundEnabled: true,
        showMessagePreview: true,
        callNotifications: true,
        groupMentionsOnly: true,
        desktopNotifications: true,
      },
    });
    res.json({ notifications: updated });
  } catch (err) {
    next(err);
  }
});

// GET /api/users/search?q=
usersRouter.get('/search', async (req, res, next) => {
  try {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) {
      res.json({ users: [] });
      return;
    }
    const clean = q.replace(/^@/, '').toLowerCase();

    const blocks = await prisma.userBlock.findMany({
      where: {
        OR: [{ blockerId: req.auth!.userId }, { blockedId: req.auth!.userId }],
      },
      select: { blockerId: true, blockedId: true },
    });
    const blockedIds = new Set(blocks.flatMap((b) => [b.blockerId, b.blockedId]));
    blockedIds.delete(req.auth!.userId);

    const users = await prisma.user.findMany({
      where: {
        deletedAt: null,
        isSuspended: false,
        id: { not: req.auth!.userId, notIn: Array.from(blockedIds) },
        OR: [
          { username: { contains: clean, mode: 'insensitive' } },
          { uniqueCode: { equals: q.toUpperCase() } },
          { displayName: { contains: q, mode: 'insensitive' } },
        ],
      },
      take: 25,
      select: {
        id: true,
        uniqueCode: true,
        username: true,
        displayName: true,
        bio: true,
        avatarUrl: true,
        role: true,
        showOnlineStatus: true,
        showLastSeen: true,
        lastSeenAt: true,
      },
    });

    const cache = getCache();
    const enriched = await Promise.all(
      users.map(async (u) => ({
        id: u.id,
        uniqueCode: u.uniqueCode,
        username: u.username,
        displayName: u.displayName,
        bio: u.bio,
        avatarUrl: u.avatarUrl,
        role: u.role,
        isOnline: u.showOnlineStatus === 'EVERYONE' ? await cache.isOnline(u.id) : false,
        lastSeenAt: u.showLastSeen === 'EVERYONE' ? u.lastSeenAt?.toISOString() ?? null : null,
      }))
    );

    res.json({ users: enriched });
  } catch (err) {
    next(err);
  }
});

// GET /api/users/me/devices
usersRouter.get('/me/devices', async (req, res, next) => {
  try {
    const devices = await prisma.device.findMany({
      where: { userId: req.auth!.userId },
      orderBy: { lastActiveAt: 'desc' },
      include: {
        sessions: {
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, ipAddress: true, createdAt: true, expiresAt: true },
          take: 1,
        },
        _count: {
          select: { oneTimePreKeys: { where: { consumedAt: null } } },
        },
      },
    });

    res.json({
      devices: devices.map((d) => ({
        id: d.id,
        deviceName: d.deviceName,
        platform: d.platform,
        userAgent: d.userAgent,
        isCurrent: d.id === req.auth!.deviceId,
        isRevoked: d.isRevoked,
        hasSignalKeys: Boolean(d.identityKeyPub),
        availableOneTimePreKeys: d._count.oneTimePreKeys,
        lastActiveAt: d.lastActiveAt.toISOString(),
        createdAt: d.createdAt.toISOString(),
        activeSession: d.sessions[0] ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/users/me/devices/:deviceId
usersRouter.delete('/me/devices/:deviceId', async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const device = await prisma.device.findFirst({
      where: { id: deviceId, userId: req.auth!.userId },
    });
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    await prisma.$transaction([
      prisma.device.update({ where: { id: deviceId }, data: { isRevoked: true } }),
      prisma.session.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);

    emitToDevice(deviceId, 'device:revoked', { deviceId });

    await logSecurityEvent({
      userId: req.auth!.userId,
      severity: 'INFO',
      eventType: 'DEVICE_REVOKED',
      ipAddress: req.ip,
      details: { deviceId },
    });

    res.json({ revoked: true, deviceId });
  } catch (err) {
    next(err);
  }
});

// GET /api/users/me/login-history
usersRouter.get('/me/login-history', async (req, res, next) => {
  try {
    const history = await prisma.loginHistory.findMany({
      where: { userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 40,
      include: { device: { select: { deviceName: true, platform: true } } },
    });
    res.json({ history });
  } catch (err) {
    next(err);
  }
});

// Contacts CRUD
usersRouter.get('/contacts', async (req, res, next) => {
  try {
    const contacts = await prisma.contact.findMany({
      where: { ownerId: req.auth!.userId },
      include: {
        contactUser: {
          select: {
            id: true,
            uniqueCode: true,
            username: true,
            displayName: true,
            bio: true,
            avatarUrl: true,
            role: true,
            lastSeenAt: true,
            showOnlineStatus: true,
            showLastSeen: true,
          },
        },
      },
      orderBy: [{ isFavorite: 'desc' }, { createdAt: 'desc' }],
    });

    const cache = getCache();
    const list = await Promise.all(
      contacts.map(async (c) => ({
        id: c.id,
        nickname: c.nickname,
        isFavorite: c.isFavorite,
        user: {
          ...c.contactUser,
          isOnline: c.contactUser.showOnlineStatus !== 'NOBODY' ? await cache.isOnline(c.contactUser.id) : false,
          lastSeenAt: c.contactUser.showLastSeen !== 'NOBODY' ? c.contactUser.lastSeenAt?.toISOString() ?? null : null,
        },
      }))
    );
    res.json({ contacts: list });
  } catch (err) {
    next(err);
  }
});

usersRouter.post('/contacts', async (req, res, next) => {
  try {
    const targetUserId = typeof req.body?.contactUserId === 'string' ? req.body.contactUserId : '';
    const uniqueCode = typeof req.body?.uniqueCode === 'string' ? req.body.uniqueCode.trim().toUpperCase() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/^@/, '').toLowerCase() : '';

    const target = await prisma.user.findFirst({
      where: {
        deletedAt: null,
        ...(targetUserId ? { id: targetUserId } : uniqueCode ? { uniqueCode } : { username }),
      },
    });
    if (!target || target.id === req.auth!.userId) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const contact = await prisma.contact.upsert({
      where: { ownerId_contactUserId: { ownerId: req.auth!.userId, contactUserId: target.id } },
      update: { nickname: req.body?.nickname || undefined },
      create: {
        ownerId: req.auth!.userId,
        contactUserId: target.id,
        nickname: req.body?.nickname || null,
      },
      include: {
        contactUser: {
          select: { id: true, uniqueCode: true, username: true, displayName: true, bio: true, avatarUrl: true },
        },
      },
    });
    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
});

// Explicit permission-based contact sync (matches hashed/normalized emails or phones)
usersRouter.post('/contacts/sync', async (req, res, next) => {
  try {
    const identifiers = Array.isArray(req.body?.identifiers) ? req.body.identifiers.slice(0, 200) : [];
    const cleaned = identifiers.map((v: unknown) => String(v).trim().toLowerCase()).filter(Boolean);
    if (cleaned.length === 0) {
      res.json({ matched: [] });
      return;
    }

    const matchedUsers = await prisma.user.findMany({
      where: {
        deletedAt: null,
        id: { not: req.auth!.userId },
        OR: [{ email: { in: cleaned } }, { phone: { in: cleaned } }],
      },
      select: { id: true, uniqueCode: true, username: true, displayName: true, bio: true, avatarUrl: true },
    });

    for (const u of matchedUsers) {
      await prisma.contact.upsert({
        where: { ownerId_contactUserId: { ownerId: req.auth!.userId, contactUserId: u.id } },
        update: {},
        create: { ownerId: req.auth!.userId, contactUserId: u.id },
      });
    }

    res.json({ matched: matchedUsers });
  } catch (err) {
    next(err);
  }
});

usersRouter.delete('/contacts/:contactUserId', async (req, res, next) => {
  try {
    await prisma.contact.deleteMany({
      where: { ownerId: req.auth!.userId, contactUserId: req.params.contactUserId },
    });
    res.json({ removed: true });
  } catch (err) {
    next(err);
  }
});

// Block & unblock
usersRouter.get('/blocks', async (req, res, next) => {
  try {
    const blocks = await prisma.userBlock.findMany({
      where: { blockerId: req.auth!.userId },
      include: { blocked: { select: { id: true, username: true, displayName: true, avatarUrl: true, uniqueCode: true } } },
    });
    res.json({ blocks });
  } catch (err) {
    next(err);
  }
});

usersRouter.post('/blocks', async (req, res, next) => {
  try {
    const blockedId = String(req.body?.userId ?? '');
    if (!blockedId || blockedId === req.auth!.userId) {
      res.status(400).json({ error: 'Invalid user to block' });
      return;
    }
    await prisma.userBlock.upsert({
      where: { blockerId_blockedId: { blockerId: req.auth!.userId, blockedId } },
      update: {},
      create: { blockerId: req.auth!.userId, blockedId },
    });
    res.status(201).json({ blocked: true });
  } catch (err) {
    next(err);
  }
});

usersRouter.delete('/blocks/:userId', async (req, res, next) => {
  try {
    await prisma.userBlock.deleteMany({
      where: { blockerId: req.auth!.userId, blockedId: req.params.userId },
    });
    res.json({ blocked: false });
  } catch (err) {
    next(err);
  }
});

// Reports (metadata only — never message plaintext!)
usersRouter.post('/reports', async (req, res, next) => {
  try {
    const parsed = reportSchema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.reportedUserId && !parsed.data.reportedConversationId)) {
      res.status(400).json({ error: 'Specify a user or group and a valid report reason.' });
      return;
    }
    const report = await prisma.report.create({
      data: {
        reporterId: req.auth!.userId,
        reportedUserId: parsed.data.reportedUserId ?? null,
        reportedConversationId: parsed.data.reportedConversationId ?? null,
        reason: parsed.data.reason,
        details: parsed.data.details ?? null,
      },
    });
    await logAudit({
      actorId: req.auth!.userId,
      action: 'REPORT_CREATED',
      targetType: parsed.data.reportedUserId ? 'USER' : 'CONVERSATION',
      targetId: parsed.data.reportedUserId ?? parsed.data.reportedConversationId,
      metadata: { reason: parsed.data.reason },
      ipAddress: req.ip,
    });
    res.status(201).json({ report });
  } catch (err) {
    next(err);
  }
});
