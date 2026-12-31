import { Router } from 'express';
import { uploadPreKeyBundleSchema, keyBackupSchema } from '@bairiya/shared';
import { prisma } from '../../lib/prisma.js';
import { requireAuth } from '../../middleware/auth.js';
import { logSecurityEvent } from '../audit.js';

export const keysRouter = Router();
keysRouter.use(requireAuth);

// POST /api/keys/bundle — Upload PUBLIC Signal Protocol pre-key bundle for current device
keysRouter.post('/bundle', async (req, res, next) => {
  try {
    const parsed = uploadPreKeyBundleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid pre-key bundle' });
      return;
    }

    const { deviceId, registrationId, identityKeyPub, signedPreKey, oneTimePreKeys } = parsed.data;
    if (deviceId !== req.auth!.deviceId) {
      res.status(403).json({ error: 'Can only upload pre-keys for the authenticated device.' });
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.device.update({
        where: { id: deviceId },
        data: {
          signalRegistrationId: registrationId,
          identityKeyPub,
        },
      });

      await tx.signedPreKey.upsert({
        where: { deviceId_keyId: { deviceId, keyId: signedPreKey.keyId } },
        update: { publicKey: signedPreKey.publicKey, signature: signedPreKey.signature },
        create: {
          deviceId,
          keyId: signedPreKey.keyId,
          publicKey: signedPreKey.publicKey,
          signature: signedPreKey.signature,
        },
      });

      for (const opk of oneTimePreKeys) {
        await tx.oneTimePreKey.upsert({
          where: { deviceId_keyId: { deviceId, keyId: opk.keyId } },
          update: { publicKey: opk.publicKey, consumedAt: null },
          create: { deviceId, keyId: opk.keyId, publicKey: opk.publicKey },
        });
      }
    });

    res.status(201).json({ uploaded: true, count: oneTimePreKeys.length });
  } catch (err) {
    next(err);
  }
});

// GET /api/keys/stock — Check remaining unconsumed One-Time Pre-Keys for current device
keysRouter.get('/stock', async (req, res, next) => {
  try {
    const count = await prisma.oneTimePreKey.count({
      where: { deviceId: req.auth!.deviceId, consumedAt: null },
    });
    res.json({ deviceId: req.auth!.deviceId, remainingOneTimePreKeys: count });
  } catch (err) {
    next(err);
  }
});

// GET /api/keys/user/:userId/bundles — Fetch public pre-key bundles for all active devices of a user
// Atomically consumes one One-Time Pre-Key per device when available (Signal X3DH spec)
keysRouter.get('/user/:userId/bundles', async (req, res, next) => {
  try {
    const { userId } = req.params;
    const consume = req.query.consume !== 'false';

    const devices = await prisma.device.findMany({
      where: {
        userId,
        isRevoked: false,
        identityKeyPub: { not: null },
        signalRegistrationId: { not: null },
      },
      include: {
        signedPreKeys: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { lastActiveAt: 'desc' },
    });

    const bundles = [];
    for (const d of devices) {
      const spk = d.signedPreKeys[0];
      if (!spk || !d.identityKeyPub || !d.signalRegistrationId) continue;

      let oneTimePreKey: { keyId: number; publicKey: string } | null = null;
      if (consume) {
        const candidate = await prisma.oneTimePreKey.findFirst({
          where: { deviceId: d.id, consumedAt: null },
          orderBy: { createdAt: 'asc' },
        });
        if (candidate) {
          const updated = await prisma.oneTimePreKey.updateMany({
            where: { id: candidate.id, consumedAt: null },
            data: { consumedAt: new Date() },
          });
          if (updated.count === 1) {
            oneTimePreKey = { keyId: candidate.keyId, publicKey: candidate.publicKey };
          }
        }
      }

      bundles.push({
        userId: d.userId,
        deviceId: d.id,
        registrationId: d.signalRegistrationId,
        identityKeyPub: d.identityKeyPub,
        signedPreKey: {
          keyId: spk.keyId,
          publicKey: spk.publicKey,
          signature: spk.signature,
        },
        oneTimePreKey,
      });
    }

    res.json({ bundles });
  } catch (err) {
    next(err);
  }
});

// PUT /api/keys/backup — Store user-controlled encrypted E2EE key backup (opaque ciphertext)
keysRouter.put('/backup', async (req, res, next) => {
  try {
    const parsed = keyBackupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid backup payload' });
      return;
    }

    const backup = await prisma.encryptedKeyBackup.upsert({
      where: { userId: req.auth!.userId },
      update: {
        ciphertext: parsed.data.ciphertext,
        salt: parsed.data.salt,
        iv: parsed.data.iv,
        version: parsed.data.version,
        kdfParams: parsed.data.kdfParams,
      },
      create: {
        userId: req.auth!.userId,
        ciphertext: parsed.data.ciphertext,
        salt: parsed.data.salt,
        iv: parsed.data.iv,
        version: parsed.data.version,
        kdfParams: parsed.data.kdfParams,
      },
    });

    await logSecurityEvent({
      userId: req.auth!.userId,
      severity: 'INFO',
      eventType: 'KEY_BACKUP_UPDATED',
      ipAddress: req.ip,
    });

    res.json({ saved: true, updatedAt: backup.updatedAt.toISOString(), version: backup.version });
  } catch (err) {
    next(err);
  }
});

// GET /api/keys/backup — Retrieve user-controlled encrypted E2EE key backup
keysRouter.get('/backup', async (req, res, next) => {
  try {
    const backup = await prisma.encryptedKeyBackup.findUnique({
      where: { userId: req.auth!.userId },
    });
    if (!backup) {
      res.json({ backup: null });
      return;
    }
    res.json({
      backup: {
        ciphertext: backup.ciphertext,
        salt: backup.salt,
        iv: backup.iv,
        version: backup.version,
        kdfParams: backup.kdfParams,
        updatedAt: backup.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});
