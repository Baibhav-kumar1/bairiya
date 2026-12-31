import { describe, it, expect } from 'vitest';
import { BairiyaSignalStore } from './signalStore';
import {
  computeSafetyNumber,
  decryptDirectEnvelope,
  decryptDownloadedFile,
  encryptDirectMessage,
  encryptFileForUpload,
  encryptGroupMessage,
  ensureDevicePreKeys,
  exportEncryptedKeyBackup,
  restoreEncryptedKeyBackup,
  storePeerSenderKey,
  type PublicPreKeyBundle,
} from './e2ee';
import type { DecryptedMessagePayload } from '@bairiya/shared';

describe('Bairiya End-to-End Encryption (Signal Protocol + WebCrypto)', () => {
  it('establishes X3DH + Double Ratchet session and exchanges encrypted 1:1 messages bidirectionally', async () => {
    const aliceStore = new BairiyaSignalStore('test-alice-1');
    const bobStore = new BairiyaSignalStore('test-bob-1');

    let aliceBundle!: PublicPreKeyBundle;
    let bobBundle!: PublicPreKeyBundle;

    await ensureDevicePreKeys(aliceStore, 'dev-alice-1', async (b) => {
      aliceBundle = {
        userId: 'user-alice',
        deviceId: b.deviceId,
        registrationId: b.registrationId,
        identityKeyPub: b.identityKeyPub,
        signedPreKey: b.signedPreKey,
        oneTimePreKey: b.oneTimePreKeys[0],
      };
    });

    await ensureDevicePreKeys(bobStore, 'dev-bob-1', async (b) => {
      bobBundle = {
        userId: 'user-bob',
        deviceId: b.deviceId,
        registrationId: b.registrationId,
        identityKeyPub: b.identityKeyPub,
        signedPreKey: b.signedPreKey,
        oneTimePreKey: b.oneTimePreKeys[0],
      };
    });

    // Alice -> Bob (message 1: PREKEY)
    const msg1: DecryptedMessagePayload = { version: 1, type: 'TEXT', text: 'Hello Bob, top secret!' };
    const env1List = await encryptDirectMessage({
      store: aliceStore,
      myUserId: 'user-alice',
      myDeviceId: 'dev-alice-1',
      peerBundles: [bobBundle],
      payload: msg1,
    });
    const envForBob1 = env1List.find((e) => e.recipientUserId === 'user-bob')!;
    const selfCopyForAlice1 = env1List.find((e) => e.recipientUserId === 'user-alice')!;
    expect(envForBob1.envelopeType).toBe('PREKEY');
    expect(envForBob1.ciphertext).not.toContain('top secret');

    const decBob1 = await decryptDirectEnvelope({
      store: bobStore,
      senderUserId: 'user-alice',
      senderDeviceId: 'dev-alice-1',
      envelope: envForBob1,
      myUserId: 'user-bob',
    });
    expect(decBob1.text).toBe('Hello Bob, top secret!');

    // Sender can decrypt own self-copy
    const decAliceSelf = await decryptDirectEnvelope({
      store: aliceStore,
      senderUserId: 'user-alice',
      senderDeviceId: 'dev-alice-1',
      envelope: selfCopyForAlice1,
      myUserId: 'user-alice',
    });
    expect(decAliceSelf.text).toBe('Hello Bob, top secret!');

    // Alice -> Bob (message 2: ratcheted forward, still PREKEY until Bob replies per Signal Protocol spec)
    const msg2: DecryptedMessagePayload = { version: 1, type: 'TEXT', text: 'Second ratcheted message.' };
    const env2List = await encryptDirectMessage({
      store: aliceStore,
      myUserId: 'user-alice',
      myDeviceId: 'dev-alice-1',
      peerBundles: [bobBundle],
      payload: msg2,
    });
    const envForBob2 = env2List.find((e) => e.recipientUserId === 'user-bob')!;
    expect(envForBob2.ciphertext).not.toBe(envForBob1.ciphertext);

    const decBob2 = await decryptDirectEnvelope({
      store: bobStore,
      senderUserId: 'user-alice',
      senderDeviceId: 'dev-alice-1',
      envelope: envForBob2,
      myUserId: 'user-bob',
    });
    expect(decBob2.text).toBe('Second ratcheted message.');

    // Bob -> Alice reply (Double Ratchet DH step -> WHISPER!)
    const reply: DecryptedMessagePayload = { version: 1, type: 'TEXT', text: 'Received loud and clear, Alice!' };
    const replyList = await encryptDirectMessage({
      store: bobStore,
      myUserId: 'user-bob',
      myDeviceId: 'dev-bob-1',
      peerBundles: [aliceBundle],
      payload: reply,
    });
    const envForAlice = replyList.find((e) => e.recipientUserId === 'user-alice')!;
    expect(envForAlice.envelopeType).toBe('WHISPER');
    const decAlice = await decryptDirectEnvelope({
      store: aliceStore,
      senderUserId: 'user-bob',
      senderDeviceId: 'dev-bob-1',
      envelope: envForAlice,
      myUserId: 'user-alice',
    });
    expect(decAlice.text).toBe('Received loud and clear, Alice!');

    // Alice -> Bob (message 3: now WHISPER after Bob's reply acknowledged session!)
    const msg3: DecryptedMessagePayload = { version: 1, type: 'TEXT', text: 'Session confirmed with DH ratchet!' };
    const env3List = await encryptDirectMessage({
      store: aliceStore,
      myUserId: 'user-alice',
      myDeviceId: 'dev-alice-1',
      peerBundles: [bobBundle],
      payload: msg3,
    });
    const envForBob3 = env3List.find((e) => e.recipientUserId === 'user-bob')!;
    expect(envForBob3.envelopeType).toBe('WHISPER');
    const decBob3 = await decryptDirectEnvelope({
      store: bobStore,
      senderUserId: 'user-alice',
      senderDeviceId: 'dev-alice-1',
      envelope: envForBob3,
      myUserId: 'user-bob',
    });
    expect(decBob3.text).toBe('Session confirmed with DH ratchet!');

    // Safety numbers must be symmetric
    const snAlice = await computeSafetyNumber(aliceBundle.identityKeyPub, bobBundle.identityKeyPub);
    const snBob = await computeSafetyNumber(bobBundle.identityKeyPub, aliceBundle.identityKeyPub);
    expect(snAlice).toBe(snBob);
    expect(snAlice.split(' ')).toHaveLength(12);
  });

  it('encrypts group messages with ratcheted Sender Keys and supports out-of-order decryption', async () => {
    const aliceStore = new BairiyaSignalStore('grp-alice');
    const bobStore = new BairiyaSignalStore('grp-bob');

    await ensureDevicePreKeys(aliceStore, 'd-a', async () => {});
    await ensureDevicePreKeys(bobStore, 'd-b', async () => {});

    const g1 = await encryptGroupMessage({
      store: aliceStore,
      groupId: 'grp-1',
      myUserId: 'alice',
      myDeviceId: 'd-a',
      memberIds: ['alice', 'bob'],
      payload: { version: 1, type: 'TEXT', text: 'Group message #1' },
    });

    // Distribute initial Sender Key to Bob
    await storePeerSenderKey(bobStore, 'grp-1', 'alice', g1.senderKey);

    const g2 = await encryptGroupMessage({
      store: aliceStore,
      groupId: 'grp-1',
      myUserId: 'alice',
      myDeviceId: 'd-a',
      memberIds: ['alice', 'bob'],
      payload: { version: 1, type: 'TEXT', text: 'Group message #2' },
    });

    // Deliver #2 before #1 to verify skipped key handling
    const bobEnv2 = g2.envelopes.find((e) => e.recipientUserId === 'bob')!;
    const bobEnv1 = g1.envelopes.find((e) => e.recipientUserId === 'bob')!;

    const dec2 = await decryptDirectEnvelope({
      store: bobStore,
      senderUserId: 'alice',
      senderDeviceId: 'd-a',
      envelope: bobEnv2,
      myUserId: 'bob',
    });
    expect(dec2.text).toBe('Group message #2');

    const dec1 = await decryptDirectEnvelope({
      store: bobStore,
      senderUserId: 'alice',
      senderDeviceId: 'd-a',
      envelope: bobEnv1,
      myUserId: 'bob',
    });
    expect(dec1.text).toBe('Group message #1');
  });

  it('encrypts attachments with AES-256-GCM and rejects tampered ciphertext', async () => {
    const raw = new TextEncoder().encode('Confidential PDF bytes 1234567890');
    const enc = await encryptFileForUpload(raw.buffer);
    expect(enc.encryptedBytes.length).toBeGreaterThan(raw.length);

    const dec = await decryptDownloadedFile(
      enc.encryptedBytes.slice().buffer,
      enc.fileKeyBase64,
      enc.ivBase64,
      enc.ciphertextSha256Hex
    );
    expect(new TextDecoder().decode(dec)).toBe('Confidential PDF bytes 1234567890');

    // Flip one byte to simulate tampering
    const tampered = new Uint8Array(enc.encryptedBytes);
    tampered[0] ^= 0xff;
    await expect(
      decryptDownloadedFile(tampered.slice().buffer, enc.fileKeyBase64, enc.ivBase64, enc.ciphertextSha256Hex)
    ).rejects.toThrow(/integrity verification failed/i);
  });

  it('exports and restores passphrase-encrypted E2EE key backups safely', async () => {
    const store1 = new BairiyaSignalStore('backup-src');
    await ensureDevicePreKeys(store1, 'dev-1', async () => {});
    const originalPub = await store1.getIdentityKeyPair();

    const backup = await exportEncryptedKeyBackup(store1, 'SuperStrongBackup#2026');

    const store2 = new BairiyaSignalStore('backup-dst');
    await expect(restoreEncryptedKeyBackup(store2, backup, 'wrong-password')).rejects.toThrow();

    await restoreEncryptedKeyBackup(store2, backup, 'SuperStrongBackup#2026');
    const restoredPub = await store2.getIdentityKeyPair();
    expect(new Uint8Array(restoredPub!.pubKey)).toEqual(new Uint8Array(originalPub!.pubKey));
  });
});
