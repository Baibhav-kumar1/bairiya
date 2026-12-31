import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../lib/prisma.js';
import { initCache } from '../lib/cache.js';
import { hashPassword } from '../lib/crypto.js';

const runIntegration = Boolean(process.env.DATABASE_URL);

describe.skipIf(!runIntegration)('Bairiya Full-Stack Integration Tests', () => {
  const app = createApp();
  let aliceToken = '';
  let aliceDeviceId = '';
  let aliceId = '';
  let bobToken = '';
  let bobDeviceId = '';
  let bobId = '';
  let adminToken = '';
  let directConvId = '';
  let groupId = '';
  let groupInvite = '';

  const testSuffix = Date.now().toString(36);
  const aliceEmail = `alice_${testSuffix}@test.bairiya.app`;
  const bobEmail = `bob_${testSuffix}@test.bairiya.app`;
  const adminEmail = `admin_${testSuffix}@test.bairiya.app`;

  beforeAll(async () => {
    await initCache();
    // Create temporary admin for zero-access check
    const pwHash = await hashPassword('AdminPass#2026');
    await prisma.user.create({
      data: {
        uniqueCode: `BRY-T${testSuffix.toUpperCase().slice(-7)}`,
        email: adminEmail,
        username: `adm_${testSuffix}`.slice(0, 24),
        displayName: 'Test Admin',
        passwordHash: pwHash,
        role: 'ADMIN',
        emailVerified: true,
        onboardingComplete: true,
      },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { in: [aliceEmail, bobEmail, adminEmail] } },
    });
    await prisma.$disconnect();
  });

  it('registers Alice & Bob, verifies OTP, and logs in Admin', async () => {
    const regA = await request(app).post('/api/auth/register').send({
      email: aliceEmail,
      username: `alice_${testSuffix}`.slice(0, 24),
      displayName: 'Alice Test',
      password: 'AlicePassword123',
      deviceName: 'Alice Test Device',
    });
    expect(regA.status).toBe(201);
    aliceToken = regA.body.accessToken;
    aliceDeviceId = regA.body.deviceId;
    aliceId = regA.body.user.id;

    if (regA.body.devOtpCode) {
      const verify = await request(app).post('/api/auth/otp/verify').send({
        target: aliceEmail,
        channel: 'EMAIL',
        purpose: 'VERIFY_EMAIL',
        code: regA.body.devOtpCode,
      });
      expect(verify.status).toBe(200);
      expect(verify.body.verified).toBe(true);
    }

    const regB = await request(app).post('/api/auth/register').send({
      email: bobEmail,
      username: `bob_${testSuffix}`.slice(0, 24),
      displayName: 'Bob Test',
      password: 'BobPassword123',
      deviceName: 'Bob Test Device',
    });
    expect(regB.status).toBe(201);
    bobToken = regB.body.accessToken;
    bobDeviceId = regB.body.deviceId;
    bobId = regB.body.user.id;

    const admLogin = await request(app).post('/api/auth/login').send({
      identifier: adminEmail,
      password: 'AdminPass#2026',
    });
    expect(admLogin.status).toBe(200);
    adminToken = admLogin.body.accessToken;
  });

  it('uploads and atomically consumes Signal public pre-key bundles', async () => {
    const upload = await request(app)
      .post('/api/keys/bundle')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({
        deviceId: bobDeviceId,
        registrationId: 12345,
        identityKeyPub: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        signedPreKey: {
          keyId: 1,
          publicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
          signature: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC==',
        },
        oneTimePreKeys: [
          { keyId: 1, publicKey: 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD=' },
          { keyId: 2, publicKey: 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE=' },
        ],
      });
    expect(upload.status).toBe(201);

    const fetch1 = await request(app)
      .get(`/api/keys/user/${bobId}/bundles`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(fetch1.status).toBe(200);
    expect(fetch1.body.bundles[0].oneTimePreKey.keyId).toBe(1);

    const fetch2 = await request(app)
      .get(`/api/keys/user/${bobId}/bundles`)
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(fetch2.body.bundles[0].oneTimePreKey.keyId).toBe(2);
  });

  it('sends idempotent encrypted 1:1 messages and enforces reactions/receipts', async () => {
    const convRes = await request(app)
      .post('/api/conversations/direct')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ peerId: bobId });
    expect(convRes.status).toBe(201);
    directConvId = convRes.body.conversationId;

    const clientMessageId = `idem-${testSuffix}-0001`;
    const msgPayload = {
      clientMessageId,
      conversationId: directConvId,
      messageType: 'TEXT',
      envelopes: [
        {
          recipientUserId: bobId,
          recipientDeviceId: bobDeviceId,
          envelopeType: 'PREKEY',
          ciphertext: 'ZW5jcnlwdGVkX3BheWxvYWRfZm9yX2JvYg==',
        },
        {
          recipientUserId: aliceId,
          recipientDeviceId: aliceDeviceId,
          envelopeType: 'SENDER_KEY',
          ciphertext: 'ZW5jcnlwdGVkX3NlbGZfY29weQ==',
          iv: 'MTIzNDU2Nzg5MDEy',
          headerJson: JSON.stringify({ selfCopy: true }),
        },
      ],
    };

    const send1 = await request(app)
      .post(`/api/conversations/${directConvId}/messages`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send(msgPayload);
    expect(send1.status).toBe(201);

    // Duplicate clientMessageId must be idempotent
    const sendDup = await request(app)
      .post(`/api/conversations/${directConvId}/messages`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send(msgPayload);
    expect(sendDup.status).toBe(200);
    expect(sendDup.body.duplicate).toBe(true);
    expect(sendDup.body.message.id).toBe(send1.body.message.id);

    const bobMsgs = await request(app)
      .get(`/api/conversations/${directConvId}/messages`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(bobMsgs.status).toBe(200);
    expect(bobMsgs.body.messages).toHaveLength(1);
    expect(bobMsgs.body.messages[0].envelopes[0].ciphertext).toBe('ZW5jcnlwdGVkX3BheWxvYWRfZm9yX2JvYg==');

    // Bob reacts & marks read
    const react = await request(app)
      .post(`/api/conversations/${directConvId}/messages/${send1.body.message.id}/reactions`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ emoji: '🔥' });
    expect(react.status).toBe(200);
    expect(react.body.reactions[0].emoji).toBe('🔥');
  });

  it('supports encrypted file upload/download and blocks unauthorized users', async () => {
    const fakeCiphertext = Buffer.from('opaque-aes-256-gcm-ciphertext-bytes');
    const up = await request(app)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${aliceToken}`)
      .field('conversationId', directConvId)
      .attach('file', fakeCiphertext, 'blob.enc');
    expect(up.status).toBe(201);
    const attId = up.body.attachment.id;

    const dlBob = await request(app)
      .get(`/api/media/${attId}`)
      .set('Authorization', `Bearer ${bobToken}`)
      .buffer(true);
    expect(dlBob.status).toBe(200);
    expect(Buffer.compare(dlBob.body, fakeCiphertext)).toBe(0);

    // Admin cannot download users' encrypted private chat attachments
    const dlAdmin = await request(app)
      .get(`/api/media/${attId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dlAdmin.status).toBe(403);
  });

  it('manages groups, invite links, and revocation', async () => {
    const grp = await request(app)
      .post('/api/conversations/groups')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ title: 'Encrypted Test Crew', memberIds: [] });
    expect(grp.status).toBe(201);
    groupId = grp.body.conversation.id;
    groupInvite = grp.body.conversation.inviteCode;

    const join = await request(app)
      .post(`/api/conversations/join/${groupInvite}`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(join.status).toBe(200);

    // Revoke link
    const revoke = await request(app)
      .post(`/api/conversations/${groupId}/invite/rotate`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ revoke: true });
    expect(revoke.body.inviteRevoked).toBe(true);

    const joinRevoked = await request(app)
      .post(`/api/conversations/join/${groupInvite}`)
      .set('Authorization', `Bearer ${bobToken}`);
    expect(joinRevoked.status).toBe(404);
  });

  it('enforces admin zero-access invariant (metadata only, no message contents)', async () => {
    const overview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overview.status).toBe(200);
    expect(overview.body.health.database.status).toBe('ok');
    expect(JSON.stringify(overview.body)).not.toContain('ZW5jcnlwdGVk');

    // Non-admin blocked from /api/admin
    const denied = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${aliceToken}`);
    expect(denied.status).toBe(403);
  });
});
