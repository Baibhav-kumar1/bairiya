import {
  KeyHelper,
  SessionBuilder,
  SessionCipher,
  SignalProtocolAddress,
  type DeviceType,
} from '@privacyresearch/libsignal-protocol-typescript';
import type { DecryptedMessagePayload } from '@bairiya/shared';
import {
  BairiyaSignalStore,
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from './signalStore';

export interface PublicPreKeyBundle {
  userId: string;
  deviceId: string;
  registrationId: number;
  identityKeyPub: string;
  signedPreKey: {
    keyId: number;
    publicKey: string;
    signature: string;
  };
  oneTimePreKey?: {
    keyId: number;
    publicKey: string;
  } | null;
}

export interface EncryptedEnvelopeInput {
  recipientUserId: string;
  recipientDeviceId?: string | null;
  envelopeType: 'PREKEY' | 'WHISPER' | 'SENDER_KEY' | 'SYSTEM';
  ciphertext: string;
  iv?: string | null;
  headerJson?: string | null;
}

export interface EncryptedBackupBlob {
  ciphertext: string;
  salt: string;
  iv: string;
  version: number;
  kdfParams: { algorithm: 'PBKDF2-SHA256'; iterations: number };
}

interface StoredSenderKey {
  keyId: string;
  chainKeyBase64: string;
  iteration: number;
}

function getSubtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error('Web Crypto API is required for Bairiya E2EE.');
  return c.subtle;
}

function makeAddress(userId: string, deviceId: string): SignalProtocolAddress {
  // Deterministic numeric device suffix (1..99999) for libsignal SignalProtocolAddress
  let hash = 0;
  for (let i = 0; i < deviceId.length; i++) {
    hash = (hash * 31 + deviceId.charCodeAt(i)) >>> 0;
  }
  return new SignalProtocolAddress(userId, (hash % 99999) + 1);
}

/**
 * Generates or loads this device's Signal Protocol identity key pair, signed pre-key,
 * and one-time pre-keys. Private keys never leave IndexedDB.
 */
export async function ensureDevicePreKeys(
  store: BairiyaSignalStore,
  deviceId: string,
  uploadBundle: (bundle: {
    deviceId: string;
    registrationId: number;
    identityKeyPub: string;
    signedPreKey: { keyId: number; publicKey: string; signature: string };
    oneTimePreKeys: { keyId: number; publicKey: string }[];
  }) => Promise<void>,
  forceReplenish = false
): Promise<{ identityKeyPub: string; registrationId: number }> {
  await store.hydrate();

  let identityKeyPair = await store.getIdentityKeyPair();
  let registrationId = await store.getLocalRegistrationId();
  let needsUpload = forceReplenish;

  if (!identityKeyPair || !registrationId) {
    registrationId = KeyHelper.generateRegistrationId();
    identityKeyPair = await KeyHelper.generateIdentityKeyPair();
    await store.setIdentityKeyPair(identityKeyPair);
    await store.setLocalRegistrationId(registrationId);
    needsUpload = true;
  }

  // Ensure self-copy AES-256-GCM key exists (derived/random, never sent to server)
  if (!store.getRaw<string>('selfCopyKey')) {
    const rawKey = new Uint8Array(32);
    globalThis.crypto.getRandomValues(rawKey);
    store.setRaw('selfCopyKey', arrayBufferToBase64(rawKey));
    await store.setRaw('selfCopyKey', arrayBufferToBase64(rawKey));
  }

  if (needsUpload) {
    const signedPreKeyId = (store.getRaw<number>('lastSpkId') ?? 0) + 1;
    const signedPreKey = await KeyHelper.generateSignedPreKey(identityKeyPair, signedPreKeyId);
    await store.storeSignedPreKey(signedPreKeyId, signedPreKey.keyPair);
    await store.storeSignedPreKeySignature(signedPreKeyId, signedPreKey.signature);
    await store.setRaw('lastSpkId', signedPreKeyId);

    const startOpkId = (store.getRaw<number>('lastOpkId') ?? 0) + 1;
    const oneTimePreKeys: { keyId: number; publicKey: string }[] = [];
    for (let i = 0; i < 25; i++) {
      const keyId = startOpkId + i;
      const opk = await KeyHelper.generatePreKey(keyId);
      await store.storePreKey(keyId, opk.keyPair);
      oneTimePreKeys.push({
        keyId,
        publicKey: arrayBufferToBase64(opk.keyPair.pubKey),
      });
    }
    await store.setRaw('lastOpkId', startOpkId + 24);

    await uploadBundle({
      deviceId,
      registrationId,
      identityKeyPub: arrayBufferToBase64(identityKeyPair.pubKey),
      signedPreKey: {
        keyId: signedPreKey.keyId,
        publicKey: arrayBufferToBase64(signedPreKey.keyPair.pubKey),
        signature: arrayBufferToBase64(signedPreKey.signature),
      },
      oneTimePreKeys,
    });
  }

  return {
    identityKeyPub: arrayBufferToBase64(identityKeyPair.pubKey),
    registrationId,
  };
}

// =======================================
// AES-256-GCM symmetric helpers (WebCrypto)
// =======================================

async function aesGcmEncrypt(keyBytes: ArrayBuffer, plaintext: Uint8Array): Promise<{ ciphertext: string; iv: string }> {
  const subtle = getSubtle();
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext as BufferSource);
  return {
    ciphertext: arrayBufferToBase64(encrypted),
    iv: arrayBufferToBase64(iv),
  };
}

async function aesGcmDecrypt(keyBytes: ArrayBuffer, ciphertextB64: string, ivB64: string): Promise<Uint8Array> {
  const subtle = getSubtle();
  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const decrypted = await subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(base64ToArrayBuffer(ivB64)) },
    key,
    base64ToArrayBuffer(ciphertextB64)
  );
  return new Uint8Array(decrypted);
}

/**
 * Ratchets a Sender Key forward via HKDF-SHA256 for forward secrecy in group chats.
 */
async function ratchetChainKey(chainKeyB64: string): Promise<{ nextChainKeyB64: string; messageKeyBytes: ArrayBuffer }> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey('raw', base64ToArrayBuffer(chainKeyB64), 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode('bairiya-sender-key-ratchet-v1'),
    },
    baseKey,
    512
  );
  const nextChain = bits.slice(0, 32);
  const messageKey = bits.slice(32, 64);
  return {
    nextChainKeyB64: arrayBufferToBase64(nextChain),
    messageKeyBytes: messageKey,
  };
}

async function deriveSelfEnvelopeKey(store: BairiyaSignalStore): Promise<ArrayBuffer> {
  const subtle = getSubtle();
  const stored = store.getRaw<string>('selfCopyKey');
  if (stored) return base64ToArrayBuffer(stored);
  const idKp = await store.getIdentityKeyPair();
  if (!idKp) throw new Error('Identity key missing');
  const base = await subtle.importKey('raw', idKp.privKey, 'HKDF', false, ['deriveBits']);
  return subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(16),
      info: new TextEncoder().encode('bairiya-self-envelope-v1'),
    },
    base,
    256
  );
}

export async function createSelfEnvelope(
  store: BairiyaSignalStore,
  myUserId: string,
  myDeviceId: string,
  payload: DecryptedMessagePayload
): Promise<EncryptedEnvelopeInput> {
  const keyBytes = await deriveSelfEnvelopeKey(store);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const { ciphertext, iv } = await aesGcmEncrypt(keyBytes, encoded);
  return {
    recipientUserId: myUserId,
    recipientDeviceId: myDeviceId,
    envelopeType: 'SENDER_KEY',
    ciphertext,
    iv,
    headerJson: JSON.stringify({ selfCopy: true }),
  };
}

// =======================================
// 1:1 Signal Protocol (X3DH + Double Ratchet)
// =======================================

export async function encryptWithSignalSession(
  store: BairiyaSignalStore,
  bundle: PublicPreKeyBundle,
  payload: DecryptedMessagePayload
): Promise<EncryptedEnvelopeInput> {
  const address = makeAddress(bundle.userId, bundle.deviceId);
  const existingSession = await store.loadSession(address.toString());

  if (!existingSession) {
    const builder = new SessionBuilder(store, address);
    const deviceBundle: DeviceType = {
      registrationId: bundle.registrationId,
      identityKey: base64ToArrayBuffer(bundle.identityKeyPub),
      signedPreKey: {
        keyId: bundle.signedPreKey.keyId,
        publicKey: base64ToArrayBuffer(bundle.signedPreKey.publicKey),
        signature: base64ToArrayBuffer(bundle.signedPreKey.signature),
      },
      ...(bundle.oneTimePreKey
        ? {
            preKey: {
              keyId: bundle.oneTimePreKey.keyId,
              publicKey: base64ToArrayBuffer(bundle.oneTimePreKey.publicKey),
            },
          }
        : {}),
    };
    await builder.processPreKey(deviceBundle);
  }

  const cipher = new SessionCipher(store, address);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await cipher.encrypt(plaintext.buffer);
  const rawBody = encrypted.body ?? '';
  const ciphertext = btoa(rawBody);

  return {
    recipientUserId: bundle.userId,
    recipientDeviceId: bundle.deviceId,
    envelopeType: encrypted.type === 3 ? 'PREKEY' : 'WHISPER',
    ciphertext,
    headerJson: JSON.stringify({
      signalType: encrypted.type,
      senderRegId: await store.getLocalRegistrationId(),
    }),
  };
}

export async function encryptDirectMessage(params: {
  store: BairiyaSignalStore;
  myUserId: string;
  myDeviceId: string;
  peerBundles: PublicPreKeyBundle[];
  payload: DecryptedMessagePayload;
}): Promise<EncryptedEnvelopeInput[]> {
  const envelopes: EncryptedEnvelopeInput[] = [];

  for (const bundle of params.peerBundles) {
    const env = await encryptWithSignalSession(params.store, bundle, params.payload);
    envelopes.push(env);
  }

  // Always include encrypted self-copy so sender can decrypt their own sent history
  envelopes.push(
    await createSelfEnvelope(params.store, params.myUserId, params.myDeviceId, params.payload)
  );

  return envelopes;
}

export async function decryptDirectEnvelope(params: {
  store: BairiyaSignalStore;
  senderUserId: string;
  senderDeviceId: string | null;
  envelope: {
    envelopeType: string;
    ciphertext: string;
    iv?: string | null;
    headerJson?: string | null;
  };
  myUserId: string;
}): Promise<DecryptedMessagePayload> {
  const { store, senderUserId, senderDeviceId, envelope } = params;

  const header = envelope.headerJson ? (JSON.parse(envelope.headerJson) as Record<string, unknown>) : {};

  // Self-copy envelope
  if (header.selfCopy && envelope.iv) {
    const keyBytes = await deriveSelfEnvelopeKey(store);
    const plainBytes = await aesGcmDecrypt(keyBytes, envelope.ciphertext, envelope.iv);
    return JSON.parse(new TextDecoder().decode(plainBytes)) as DecryptedMessagePayload;
  }

  // Group Sender Key envelope
  if (envelope.envelopeType === 'SENDER_KEY' && envelope.iv && header.groupId) {
    return decryptGroupSenderKeyEnvelope(store, String(header.groupId), senderUserId, envelope.ciphertext, envelope.iv, Number(header.iteration ?? 0));
  }

  // Signal Protocol 1:1 envelope (PREKEY or WHISPER)
  if (!senderDeviceId) {
    throw new Error('Sender device ID required to decrypt Signal message');
  }
  const address = makeAddress(senderUserId, senderDeviceId);
  const cipher = new SessionCipher(store, address);
  const rawBinary = atob(envelope.ciphertext);

  let plaintextBuf: ArrayBuffer;
  if (envelope.envelopeType === 'PREKEY') {
    plaintextBuf = await cipher.decryptPreKeyWhisperMessage(rawBinary, 'binary');
  } else {
    plaintextBuf = await cipher.decryptWhisperMessage(rawBinary, 'binary');
  }

  const decoded = new TextDecoder().decode(plaintextBuf);
  return JSON.parse(decoded) as DecryptedMessagePayload;
}

// =======================================
// Group Messaging (Ratcheted Sender Keys)
// =======================================

export async function getOrCreateMySenderKey(store: BairiyaSignalStore, groupId: string, forceRotate = false): Promise<StoredSenderKey> {
  const storageKey = `senderKey:self:${groupId}`;
  const existing = store.getRaw<StoredSenderKey>(storageKey);
  if (existing && !forceRotate) return existing;

  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  const fresh: StoredSenderKey = {
    keyId: globalThis.crypto.randomUUID(),
    chainKeyBase64: arrayBufferToBase64(raw),
    iteration: 0,
  };
  await store.setRaw(storageKey, fresh);
  return fresh;
}

export async function storePeerSenderKey(
  store: BairiyaSignalStore,
  groupId: string,
  senderUserId: string,
  senderKey: StoredSenderKey
): Promise<void> {
  await store.setRaw(`senderKey:peer:${groupId}:${senderUserId}`, senderKey);
}

export async function encryptGroupMessage(params: {
  store: BairiyaSignalStore;
  groupId: string;
  myUserId: string;
  myDeviceId: string;
  memberIds: string[];
  payload: DecryptedMessagePayload;
  forceRotate?: boolean;
}): Promise<{ envelopes: EncryptedEnvelopeInput[]; senderKey: StoredSenderKey }> {
  const { store, groupId, myUserId, myDeviceId, memberIds, payload, forceRotate } = params;
  const senderKey = await getOrCreateMySenderKey(store, groupId, forceRotate);
  const { nextChainKeyB64, messageKeyBytes } = await ratchetChainKey(senderKey.chainKeyBase64);
  const currentIteration = senderKey.iteration;

  // Persist ratcheted forward chain key (forward secrecy!)
  await store.setRaw(`senderKey:self:${groupId}`, {
    ...senderKey,
    chainKeyBase64: nextChainKeyB64,
    iteration: currentIteration + 1,
  });

  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const { ciphertext, iv } = await aesGcmEncrypt(messageKeyBytes, encoded);

  const envelopes: EncryptedEnvelopeInput[] = [];
  for (const memberId of memberIds) {
    if (memberId === myUserId) continue;
    envelopes.push({
      recipientUserId: memberId,
      envelopeType: 'SENDER_KEY',
      ciphertext,
      iv,
      headerJson: JSON.stringify({
        groupId,
        keyId: senderKey.keyId,
        iteration: currentIteration,
      }),
    });
  }

  // Self-copy so sender always sees own sent messages across reload
  envelopes.push(await createSelfEnvelope(store, myUserId, myDeviceId, payload));
  return { envelopes, senderKey };
}

async function decryptGroupSenderKeyEnvelope(
  store: BairiyaSignalStore,
  groupId: string,
  senderUserId: string,
  ciphertext: string,
  iv: string,
  targetIteration: number
): Promise<DecryptedMessagePayload> {
  const storageKey = `senderKey:peer:${groupId}:${senderUserId}`;
  const state = store.getRaw<StoredSenderKey>(storageKey);
  if (!state) {
    throw new Error('Waiting for group sender key from peer');
  }

  let chain = state.chainKeyBase64;
  let iter = state.iteration;
  let messageKeyBytes: ArrayBuffer | null = null;

  // Ratchet forward up to target iteration (bounded window for safety)
  if (targetIteration < iter || targetIteration - iter > 500) {
    // Check cached skipped key if available
    const cachedKey = store.getRaw<string>(`senderKey:msg:${groupId}:${senderUserId}:${targetIteration}`);
    if (cachedKey) {
      messageKeyBytes = base64ToArrayBuffer(cachedKey);
    } else {
      throw new Error('Out-of-range group key iteration');
    }
  } else {
    while (iter <= targetIteration) {
      const step = await ratchetChainKey(chain);
      if (iter === targetIteration) {
        messageKeyBytes = step.messageKeyBytes;
      } else {
        await store.setRaw(
          `senderKey:msg:${groupId}:${senderUserId}:${iter}`,
          arrayBufferToBase64(step.messageKeyBytes)
        );
      }
      chain = step.nextChainKeyB64;
      iter++;
    }
    await store.setRaw(storageKey, {
      ...state,
      chainKeyBase64: chain,
      iteration: iter,
    });
  }

  const plainBytes = await aesGcmDecrypt(messageKeyBytes!, ciphertext, iv);
  return JSON.parse(new TextDecoder().decode(plainBytes)) as DecryptedMessagePayload;
}

// =======================================
// Encrypted Attachments (AES-256-GCM before upload)
// =======================================

export async function encryptFileForUpload(fileBytes: ArrayBuffer): Promise<{
  encryptedBytes: Uint8Array;
  fileKeyBase64: string;
  ivBase64: string;
  ciphertextSha256Hex: string;
}> {
  const subtle = getSubtle();
  const keyBytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(keyBytes);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);

  const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const encryptedBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, key, fileBytes);
  const digest = await subtle.digest('SHA-256', encryptedBuf);
  const shaHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return {
    encryptedBytes: new Uint8Array(encryptedBuf),
    fileKeyBase64: arrayBufferToBase64(keyBytes),
    ivBase64: arrayBufferToBase64(iv),
    ciphertextSha256Hex: shaHex,
  };
}

export async function decryptDownloadedFile(
  encryptedBytes: ArrayBuffer,
  fileKeyBase64: string,
  ivBase64: string,
  expectedSha256Hex?: string
): Promise<Uint8Array> {
  const subtle = getSubtle();
  if (expectedSha256Hex) {
    const digest = await subtle.digest('SHA-256', encryptedBytes);
    const actualHex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    if (actualHex !== expectedSha256Hex) {
      throw new Error('Attachment integrity verification failed (SHA-256 mismatch).');
    }
  }
  return aesGcmDecrypt(base64ToArrayBuffer(fileKeyBase64), arrayBufferToBase64(encryptedBytes), ivBase64);
}

// =======================================
// User-Controlled Encrypted Key Backup (PBKDF2 + AES-256-GCM)
// =======================================

const BACKUP_ITERATIONS = 310_000;

async function deriveBackupKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function exportEncryptedKeyBackup(
  store: BairiyaSignalStore,
  passphrase: string
): Promise<EncryptedBackupBlob> {
  if (passphrase.length < 8) {
    throw new Error('Backup passphrase must be at least 8 characters.');
  }
  const subtle = getSubtle();
  const exported = await store.exportAll();
  const plaintext = new TextEncoder().encode(JSON.stringify(exported));
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveBackupKey(passphrase, salt, BACKUP_ITERATIONS);
  const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  return {
    ciphertext: arrayBufferToBase64(encrypted),
    salt: arrayBufferToBase64(salt),
    iv: arrayBufferToBase64(iv),
    version: 1,
    kdfParams: { algorithm: 'PBKDF2-SHA256', iterations: BACKUP_ITERATIONS },
  };
}

export async function restoreEncryptedKeyBackup(
  store: BairiyaSignalStore,
  backup: EncryptedBackupBlob,
  passphrase: string
): Promise<void> {
  const subtle = getSubtle();
  const salt = new Uint8Array(base64ToArrayBuffer(backup.salt));
  const iv = new Uint8Array(base64ToArrayBuffer(backup.iv));
  const key = await deriveBackupKey(passphrase, salt, backup.kdfParams.iterations);
  const decrypted = await subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    base64ToArrayBuffer(backup.ciphertext)
  );
  const data = JSON.parse(new TextDecoder().decode(decrypted));
  await store.importAll(data);
}

// =======================================
// Safety Number / Fingerprint Verification
// =======================================

export async function computeSafetyNumber(
  myIdentityKeyPubB64: string,
  peerIdentityKeyPubB64: string
): Promise<string> {
  const subtle = getSubtle();
  const pair = [myIdentityKeyPubB64, peerIdentityKeyPubB64].sort().join('|');
  const digest = new Uint8Array(await subtle.digest('SHA-512', new TextEncoder().encode(pair)));
  // 12 groups of 5 digits = 60-digit Signal-style safety number
  const groups: string[] = [];
  for (let i = 0; i < 60; i += 5) {
    const chunk =
      ((digest[i % digest.length] << 24) |
        (digest[(i + 1) % digest.length] << 16) |
        (digest[(i + 2) % digest.length] << 8) |
        digest[(i + 3) % digest.length]) >>>
      0;
    groups.push(String(chunk % 100000).padStart(5, '0'));
  }
  return groups.join(' ');
}
