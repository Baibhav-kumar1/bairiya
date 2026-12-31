import type { Direction, KeyPairType, SessionRecordType, StorageType } from '@privacyresearch/libsignal-protocol-typescript';

// Base64 helpers that work in both Browser and Node.js
export function arrayBufferToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

const DB_NAME = 'bairiya_e2ee_keystore';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  if (!hasIndexedDB()) return undefined;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  if (!hasIndexedDB()) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key: string): Promise<void> {
  if (!hasIndexedDB()) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAllWithPrefix(prefix: string): Promise<Record<string, unknown>> {
  if (!hasIndexedDB()) return {};
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const out: Record<string, unknown> = {};
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(out);
        return;
      }
      const key = String(cursor.key);
      if (key.startsWith(prefix)) {
        out[key.slice(prefix.length)] = cursor.value;
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

interface SerializedValue {
  __t: 'ab' | 'kp' | 'raw';
  v: unknown;
}

function serialize(val: unknown): SerializedValue {
  if (val instanceof ArrayBuffer) {
    return { __t: 'ab', v: arrayBufferToBase64(val) };
  }
  if (
    val &&
    typeof val === 'object' &&
    'pubKey' in val &&
    'privKey' in val &&
    (val as KeyPairType).pubKey instanceof ArrayBuffer
  ) {
    const kp = val as KeyPairType;
    return {
      __t: 'kp',
      v: {
        pubKey: arrayBufferToBase64(kp.pubKey),
        privKey: arrayBufferToBase64(kp.privKey),
      },
    };
  }
  return { __t: 'raw', v: val };
}

function deserialize(s: SerializedValue | undefined): unknown {
  if (!s || typeof s !== 'object' || !('__t' in s)) return s;
  if (s.__t === 'ab') return base64ToArrayBuffer(s.v as string);
  if (s.__t === 'kp') {
    const kv = s.v as { pubKey: string; privKey: string };
    return {
      pubKey: base64ToArrayBuffer(kv.pubKey),
      privKey: base64ToArrayBuffer(kv.privKey),
    };
  }
  return s.v;
}

export class BairiyaSignalStore implements StorageType {
  private prefix: string;
  private mem = new Map<string, SerializedValue>();
  private hydrated = false;

  constructor(namespace: string) {
    this.prefix = `ns:${namespace}:`;
  }

  async hydrate(): Promise<void> {
    if (this.hydrated) return;
    const all = await idbGetAllWithPrefix(this.prefix);
    for (const [k, v] of Object.entries(all)) {
      this.mem.set(k, v as SerializedValue);
    }
    this.hydrated = true;
  }

  private async setItem(key: string, value: unknown): Promise<void> {
    const ser = serialize(value);
    this.mem.set(key, ser);
    await idbSet(this.prefix + key, ser);
  }

  private getItem<T>(key: string): T | undefined {
    return deserialize(this.mem.get(key)) as T | undefined;
  }

  private async removeItem(key: string): Promise<void> {
    this.mem.delete(key);
    await idbDelete(this.prefix + key);
  }

  // Raw KV helpers for group sender keys, local decrypted cache & self-copy key
  async setRaw<T>(key: string, value: T): Promise<void> {
    await this.setItem(`raw:${key}`, value);
  }

  getRaw<T>(key: string): T | undefined {
    return this.getItem<T>(`raw:${key}`);
  }

  async exportAll(): Promise<Record<string, SerializedValue>> {
    await this.hydrate();
    const out: Record<string, SerializedValue> = {};
    for (const [k, v] of this.mem.entries()) {
      out[k] = v;
    }
    return out;
  }

  async importAll(data: Record<string, SerializedValue>): Promise<void> {
    for (const [k, v] of Object.entries(data)) {
      this.mem.set(k, v);
      await idbSet(this.prefix + k, v);
    }
    this.hydrated = true;
  }

  // ---- Signal Protocol StorageType interface ----

  async getIdentityKeyPair(): Promise<KeyPairType | undefined> {
    return this.getItem<KeyPairType>('identityKey');
  }

  async setIdentityKeyPair(kp: KeyPairType): Promise<void> {
    await this.setItem('identityKey', kp);
  }

  async getLocalRegistrationId(): Promise<number | undefined> {
    return this.getItem<number>('registrationId');
  }

  async setLocalRegistrationId(id: number): Promise<void> {
    await this.setItem('registrationId', id);
  }

  async isTrustedIdentity(
    identifier: string,
    identityKey: ArrayBuffer,
    _direction: Direction
  ): Promise<boolean> {
    if (!identifier) return false;
    const trusted = this.getItem<ArrayBuffer>(`identity:${identifier}`);
    if (!trusted) {
      // Trust on first use (TOFU); users can independently verify via 60-digit Safety Number
      return true;
    }
    return arrayBufferToBase64(trusted) === arrayBufferToBase64(identityKey);
  }

  async saveIdentity(encodedAddress: string, publicKey: ArrayBuffer): Promise<boolean> {
    const existing = this.getItem<ArrayBuffer>(`identity:${encodedAddress}`);
    const changed = existing
      ? arrayBufferToBase64(existing) !== arrayBufferToBase64(publicKey)
      : false;
    await this.setItem(`identity:${encodedAddress}`, publicKey);
    return changed;
  }

  async loadPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    return this.getItem<KeyPairType>(`25519KeypreKey:${keyId}`);
  }

  async storePreKey(keyId: string | number, keyPair: KeyPairType): Promise<void> {
    await this.setItem(`25519KeypreKey:${keyId}`, keyPair);
  }

  async removePreKey(keyId: string | number): Promise<void> {
    await this.removeItem(`25519KeypreKey:${keyId}`);
  }

  async loadSignedPreKey(keyId: string | number): Promise<KeyPairType | undefined> {
    return this.getItem<KeyPairType>(`25519KeysignedKey:${keyId}`);
  }

  async storeSignedPreKey(keyId: string | number, keyPair: KeyPairType): Promise<void> {
    await this.setItem(`25519KeysignedKey:${keyId}`, keyPair);
  }

  async removeSignedPreKey(keyId: string | number): Promise<void> {
    await this.removeItem(`25519KeysignedKey:${keyId}`);
  }

  async loadSession(encodedAddress: string): Promise<SessionRecordType | undefined> {
    return this.getItem<SessionRecordType>(`session:${encodedAddress}`);
  }

  async storeSession(encodedAddress: string, record: SessionRecordType): Promise<void> {
    await this.setItem(`session:${encodedAddress}`, record);
  }

  async storeSignedPreKeySignature(keyId: number, sig: ArrayBuffer): Promise<void> {
    await this.setItem(`signedPreKeySig:${keyId}`, sig);
  }

  async loadSignedPreKeySignature(keyId: number): Promise<ArrayBuffer | undefined> {
    return this.getItem<ArrayBuffer>(`signedPreKeySig:${keyId}`);
  }

  async hasAnyKeys(): Promise<boolean> {
    await this.hydrate();
    return Boolean(this.getItem('identityKey') && this.getItem('registrationId'));
  }

  async clear(): Promise<void> {
    const keys = Array.from(this.mem.keys());
    this.mem.clear();
    await Promise.all(keys.map((k) => idbDelete(this.prefix + k)));
  }

  // Fallback helper for unused async idbGet
  static async readDirect<T>(key: string): Promise<T | undefined> {
    return idbGet<T>(key);
  }
}
