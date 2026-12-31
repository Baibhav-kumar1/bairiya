import { Router } from 'express';
import multer from 'multer';
import { prisma } from '../../lib/prisma.js';
import { maxUploadBytes } from '../../config/env.js';
import { sha256Hex } from '../../lib/crypto.js';
import {
  generateStorageKey,
  putEncryptedBlob,
  getEncryptedBlob,
  scanBufferForMalware,
} from '../../lib/storage.js';
import { requireAuth, uploadLimiter } from '../../middleware/auth.js';

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxUploadBytes },
});

// POST /api/media/upload — Upload CLIENT-ENCRYPTED attachment blob
// Server never sees the plaintext file or the AES-256-GCM file key.
mediaRouter.post('/upload', uploadLimiter, upload.single('file'), async (req, res, next) => {
  try {
    const conversationId = String(req.body?.conversationId ?? '');
    if (!conversationId || !req.file) {
      res.status(400).json({ error: 'conversationId and encrypted file blob are required.' });
      return;
    }

    const member = await prisma.conversationMember.findFirst({
      where: { conversationId, userId: req.auth!.userId, leftAt: null },
    });
    if (!member) {
      res.status(403).json({ error: 'Not a member of this conversation.' });
      return;
    }

    const ciphertextSha256 = sha256Hex(req.file.buffer);
    const scan = await scanBufferForMalware(req.file.buffer);
    const storageKey = generateStorageKey(`conv-${conversationId}`);

    await putEncryptedBlob(storageKey, req.file.buffer);

    const attachment = await prisma.encryptedAttachment.create({
      data: {
        conversationId,
        uploaderId: req.auth!.userId,
        storageKey,
        sizeBytes: req.file.buffer.length,
        encryptedMimeType: 'application/octet-stream',
        scanStatus: scan.status,
        sha256Ciphertext: ciphertextSha256,
      },
    });

    res.status(201).json({
      attachment: {
        id: attachment.id,
        sizeBytes: attachment.sizeBytes,
        scanStatus: attachment.scanStatus,
        sha256Ciphertext: attachment.sha256Ciphertext,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/media/:attachmentId — Download CLIENT-ENCRYPTED attachment blob
mediaRouter.get('/:attachmentId', async (req, res, next) => {
  try {
    const att = await prisma.encryptedAttachment.findUnique({
      where: { id: req.params.attachmentId },
    });
    if (!att) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const member = await prisma.conversationMember.findFirst({
      where: { conversationId: att.conversationId, userId: req.auth!.userId, leftAt: null },
    });
    if (!member) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (att.scanStatus === 'QUARANTINED') {
      res.status(403).json({ error: 'Attachment quarantined by security scanner.' });
      return;
    }

    const data = await getEncryptedBlob(att.storageKey);
    if (!data) {
      res.status(404).json({ error: 'Encrypted media blob missing.' });
      return;
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(data.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Ciphertext-SHA256', att.sha256Ciphertext);
    res.send(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/media/conversation/:conversationId — List encrypted attachments metadata for shared media panel
mediaRouter.get('/conversation/:conversationId', async (req, res, next) => {
  try {
    const member = await prisma.conversationMember.findFirst({
      where: { conversationId: req.params.conversationId, userId: req.auth!.userId, leftAt: null },
    });
    if (!member) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const items = await prisma.encryptedAttachment.findMany({
      where: { conversationId: req.params.conversationId, messageId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 60,
      select: {
        id: true,
        messageId: true,
        uploaderId: true,
        sizeBytes: true,
        scanStatus: true,
        sha256Ciphertext: true,
        createdAt: true,
      },
    });
    res.json({ attachments: items });
  } catch (err) {
    next(err);
  }
});
