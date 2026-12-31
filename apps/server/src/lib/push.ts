import webpush from 'web-push';
import { env } from '../config/env.js';
import { prisma } from './prisma.js';
import { logger } from './logger.js';

let vapidConfigured = false;
if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  vapidConfigured = true;
}

export function getVapidPublicKey(): string | null {
  return vapidConfigured ? env.VAPID_PUBLIC_KEY : null;
}

/**
 * Privacy-first push notification: NEVER includes decrypted message content.
 */
export async function sendPushNotification(
  userId: string,
  payload: { title: string; body: string; tag?: string; url?: string }
): Promise<void> {
  if (!vapidConfigured) return;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { pushEnabled: true },
  });
  if (!user?.pushEnabled) return;

  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  const encoded = JSON.stringify({
    title: payload.title,
    body: payload.body,
    tag: payload.tag ?? 'bairiya-alert',
    url: payload.url ?? '/app',
    timestamp: Date.now(),
  });

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          encoded
        );
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
        } else {
          logger.warn({ err, userId }, 'Failed sending web push notification');
        }
      }
    })
  );
}
