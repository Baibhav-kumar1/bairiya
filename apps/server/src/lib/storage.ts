import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export interface ScanResult {
  status: 'CLEAN' | 'QUARANTINED' | 'PENDING';
  detail?: string;
}

const s3Client =
  env.STORAGE_DRIVER === 's3' && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
    ? new S3Client({
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT || undefined,
        forcePathStyle: Boolean(env.S3_ENDPOINT),
        credentials: {
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        },
      })
    : null;

const localDir = path.resolve(process.cwd(), env.LOCAL_STORAGE_DIR);

async function ensureLocalDir() {
  await fs.mkdir(localDir, { recursive: true });
}

export function sanitizeStorageKey(key: string): string {
  const normalized = key.replace(/\\/g, '/').replace(/\.\.+/g, '').replace(/^\/+/, '');
  return normalized.replace(/[^a-zA-Z0-9._/-]/g, '_');
}

function resolveSafeLocalPath(storageKey: string): string {
  const safeKey = sanitizeStorageKey(storageKey);
  const fullPath = path.resolve(localDir, safeKey);
  const rootWithSep = localDir.endsWith(path.sep) ? localDir : `${localDir}${path.sep}`;
  if (fullPath !== localDir && !fullPath.startsWith(rootWithSep)) {
    throw new Error('Blocked unsafe storage path traversal attempt.');
  }
  return fullPath;
}

export function generateStorageKey(prefix: string): string {
  const id = crypto.randomUUID();
  return `${prefix}/${id}.enc`;
}

export async function putEncryptedBlob(storageKey: string, data: Buffer): Promise<void> {
  const safeKey = sanitizeStorageKey(storageKey);
  if (s3Client) {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: safeKey,
        Body: data,
        ContentType: 'application/octet-stream',
        ServerSideEncryption: 'AES256',
      })
    );
    return;
  }
  await ensureLocalDir();
  const fullPath = resolveSafeLocalPath(storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, data, { mode: 0o600 });
}

export async function getEncryptedBlob(storageKey: string): Promise<Buffer | null> {
  const safeKey = sanitizeStorageKey(storageKey);
  if (s3Client) {
    try {
      const res = await s3Client.send(
        new GetObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: safeKey,
        })
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch {
      return null;
    }
  }
  try {
    const fullPath = resolveSafeLocalPath(storageKey);
    return await fs.readFile(fullPath);
  } catch {
    return null;
  }
}

export async function deleteEncryptedBlob(storageKey: string): Promise<void> {
  const safeKey = sanitizeStorageKey(storageKey);
  if (s3Client) {
    await s3Client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: safeKey })).catch(() => {});
    return;
  }
  const fullPath = resolveSafeLocalPath(storageKey);
  await fs.unlink(fullPath).catch(() => {});
}

/**
 * Optional ClamAV scanning hook for uploaded blobs.
 * Note: Client-side E2EE blobs are opaque ciphertext, so ClamAV is primarily effective
 * for unencrypted avatars/public uploads or when paired with client-side validation.
 */
export async function scanBufferForMalware(data: Buffer): Promise<ScanResult> {
  if (!env.CLAMAV_HOST) {
    return { status: 'CLEAN', detail: 'clamav-not-configured' };
  }
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT });
    let response = '';
    socket.setTimeout(5000);
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      const chunkSize = 64 * 1024;
      for (let i = 0; i < data.length; i += chunkSize) {
        const chunk = data.subarray(i, i + chunkSize);
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(chunk.length, 0);
        socket.write(lenBuf);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (chunk) => {
      response += chunk.toString('utf8');
    });
    socket.on('end', () => {
      if (response.includes('FOUND')) {
        resolve({ status: 'QUARANTINED', detail: response.trim() });
      } else {
        resolve({ status: 'CLEAN' });
      }
    });
    socket.on('error', (err) => {
      logger.warn({ err }, 'ClamAV scan error; marking PENDING');
      resolve({ status: 'PENDING', detail: 'scanner-unreachable' });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ status: 'PENDING', detail: 'scanner-timeout' });
    });
  });
}

export async function getStorageHealth(): Promise<{
  driver: string;
  status: 'ok' | 'degraded';
  totalBytes: number;
  objectCount: number;
}> {
  if (s3Client) {
    try {
      await s3Client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
      return { driver: 's3', status: 'ok', totalBytes: 0, objectCount: 0 };
    } catch {
      return { driver: 's3', status: 'degraded', totalBytes: 0, objectCount: 0 };
    }
  }
  try {
    await ensureLocalDir();
    let totalBytes = 0;
    let objectCount = 0;
    const walk = async (dir: string) => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else {
          const stat = await fs.stat(full);
          totalBytes += stat.size;
          objectCount++;
        }
      }
    };
    await walk(localDir);
    return { driver: 'local', status: 'ok', totalBytes, objectCount };
  } catch {
    return { driver: 'local', status: 'degraded', totalBytes: 0, objectCount: 0 };
  }
}
