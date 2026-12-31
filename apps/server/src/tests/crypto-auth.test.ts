import { describe, it, expect } from 'vitest';
import {
  hashPassword,
  verifyPassword,
  encryptServerSecret,
  decryptServerSecret,
  generateNumericOtp,
  generateUniqueUserCode,
  sha256Hex,
} from '../lib/crypto.js';
import { registerSchema, sendMessageSchema, isStrongPassword } from '@bairiya/shared';
import { sanitizeStorageKey } from '../lib/storage.js';

describe('Bairiya Server Security Primitives', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const pw = 'BairiyaStrongPass#2026';
    const hashed = await hashPassword(pw);
    expect(hashed).toContain('$argon2id$');
    expect(await verifyPassword(hashed, pw)).toBe(true);
    expect(await verifyPassword(hashed, 'WrongPassword123')).toBe(false);
  });

  it('encrypts and decrypts server-side secrets (TOTP) with AES-256-GCM', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const enc = encryptServerSecret(secret);
    expect(enc).not.toContain(secret);
    expect(decryptServerSecret(enc)).toBe(secret);
  });

  it('generates secure numeric OTPs and unique BRY codes', () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);
    const code = generateUniqueUserCode();
    expect(code).toMatch(/^BRY-[A-F0-9]{8}$/);
    expect(sha256Hex('abc')).toHaveLength(64);
  });

  it('validates registration and message envelope schemas strictly', () => {
    expect(
      registerSchema.safeParse({
        email: 'weak@example.com',
        username: 'ab',
        displayName: 'Test',
        password: 'short',
      }).success
    ).toBe(false);

    expect(
      registerSchema.safeParse({
        email: 'valid@example.com',
        username: 'valid_user',
        displayName: 'Valid User',
        password: 'StrongPassword1',
        phone: '+919876543210',
      }).success
    ).toBe(true);

    expect(
      sendMessageSchema.safeParse({
        clientMessageId: '12345678-1234-1234-1234-123456789012',
        conversationId: '12345678-1234-1234-1234-123456789012',
        messageType: 'TEXT',
        envelopes: [
          {
            recipientUserId: '12345678-1234-1234-1234-123456789012',
            envelopeType: 'PREKEY',
            ciphertext: 'b3BhcXVlX2NpcGhlcnRleHQ=',
          },
        ],
      }).success
    ).toBe(true);
  });

  it('rejects common weak passwords and blocks storage path traversal', () => {
    expect(isStrongPassword('Password123')).toBe(false);
    expect(isStrongPassword('Qwerty12345')).toBe(false);
    expect(isStrongPassword('Bairiya#Vault99')).toBe(true);
    expect(sanitizeStorageKey('../../etc/passwd')).not.toContain('..');
    expect(sanitizeStorageKey('..\\..\\secret.txt')).not.toContain('..');
  });
});
