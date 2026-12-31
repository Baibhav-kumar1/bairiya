import { Router } from 'express';
import { prisma } from '../../lib/prisma.js';
import { getVapidPublicKey } from '../../lib/push.js';
import { requireAuth } from '../../middleware/auth.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/vapid-public-key', (_req, res) => {
  res.json({ publicKey: getVapidPublicKey() });
});

notificationsRouter.post('/subscribe', async (req, res, next) => {
  try {
    const { endpoint, keys } = req.body ?? {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      res.status(400).json({ error: 'Invalid push subscription object.' });
      return;
    }
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: req.auth!.userId, deviceId: req.auth!.deviceId, p256dh: keys.p256dh, auth: keys.auth },
      create: {
        userId: req.auth!.userId,
        deviceId: req.auth!.deviceId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
      },
    });
    res.status(201).json({ subscribed: true });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.get('/', async (req, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    const unreadCount = await prisma.notification.count({
      where: { userId: req.auth!.userId, isRead: false },
    });
    res.json({ notifications, unreadCount });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/read-all', async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { userId: req.auth!.userId, isRead: false },
      data: { isRead: true },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch('/:id/read', async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { id: req.params.id, userId: req.auth!.userId },
      data: { isRead: true },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});
