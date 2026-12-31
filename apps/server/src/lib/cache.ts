import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

export interface CacheBackend {
  mode: 'redis' | 'memory';
  setOnline(userId: string, socketId: string): Promise<void>;
  setOffline(userId: string, socketId: string): Promise<boolean>; // returns true if user has no remaining sockets
  isOnline(userId: string): Promise<boolean>;
  getOnlineUsers(): Promise<string[]>;
  getSocketCount(userId: string): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  healthCheck(): Promise<{ status: 'ok' | 'degraded'; mode: string }>;
  getRedisClients(): { pub: Redis; sub: Redis } | null;
  disconnect(): Promise<void>;
}

class MemoryCache implements CacheBackend {
  mode: 'memory' = 'memory';
  private sockets = new Map<string, Set<string>>();
  private kv = new Map<string, { value: string; expiresAt: number | null }>();

  async setOnline(userId: string, socketId: string): Promise<void> {
    let set = this.sockets.get(userId);
    if (!set) {
      set = new Set();
      this.sockets.set(userId, set);
    }
    set.add(socketId);
  }

  async setOffline(userId: string, socketId: string): Promise<boolean> {
    const set = this.sockets.get(userId);
    if (!set) return true;
    set.delete(socketId);
    if (set.size === 0) {
      this.sockets.delete(userId);
      return true;
    }
    return false;
  }

  async isOnline(userId: string): Promise<boolean> {
    const set = this.sockets.get(userId);
    return !!set && set.size > 0;
  }

  async getOnlineUsers(): Promise<string[]> {
    return Array.from(this.sockets.keys());
  }

  async getSocketCount(userId: string): Promise<number> {
    return this.sockets.get(userId)?.size ?? 0;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.kv.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.kv.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    });
  }

  async del(key: string): Promise<void> {
    this.kv.delete(key);
  }

  async healthCheck(): Promise<{ status: 'ok' | 'degraded'; mode: string }> {
    return { status: 'ok', mode: 'memory-fallback' };
  }

  getRedisClients() {
    return null;
  }

  async disconnect() {
    this.sockets.clear();
    this.kv.clear();
  }
}

class RedisCache implements CacheBackend {
  mode: 'redis' = 'redis';
  private client: Redis;
  private pub: Redis;
  private sub: Redis;

  constructor(url: string) {
    this.client = new Redis(url, { maxRetriesPerRequest: 3, lazyConnect: true });
    this.pub = new Redis(url, { maxRetriesPerRequest: 3, lazyConnect: true });
    this.sub = new Redis(url, { maxRetriesPerRequest: 3, lazyConnect: true });
  }

  async connect() {
    await Promise.all([this.client.connect(), this.pub.connect(), this.sub.connect()]);
  }

  async setOnline(userId: string, socketId: string): Promise<void> {
    await this.client.sadd(`presence:user:${userId}`, socketId);
    await this.client.expire(`presence:user:${userId}`, 3600);
    await this.client.sadd('presence:online_users', userId);
  }

  async setOffline(userId: string, socketId: string): Promise<boolean> {
    await this.client.srem(`presence:user:${userId}`, socketId);
    const remaining = await this.client.scard(`presence:user:${userId}`);
    if (remaining === 0) {
      await this.client.srem('presence:online_users', userId);
      return true;
    }
    return false;
  }

  async isOnline(userId: string): Promise<boolean> {
    return (await this.client.scard(`presence:user:${userId}`)) > 0;
  }

  async getOnlineUsers(): Promise<string[]> {
    return this.client.smembers('presence:online_users');
  }

  async getSocketCount(userId: string): Promise<number> {
    return this.client.scard(`presence:user:${userId}`);
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, value);
    }
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async healthCheck(): Promise<{ status: 'ok' | 'degraded'; mode: string }> {
    try {
      const pong = await this.client.ping();
      return { status: pong === 'PONG' ? 'ok' : 'degraded', mode: 'redis' };
    } catch {
      return { status: 'degraded', mode: 'redis' };
    }
  }

  getRedisClients() {
    return { pub: this.pub, sub: this.sub };
  }

  async disconnect() {
    await Promise.all([this.client.quit(), this.pub.quit(), this.sub.quit()]);
  }
}

let cacheInstance: CacheBackend = new MemoryCache();

export async function initCache(): Promise<CacheBackend> {
  if (env.REDIS_URL) {
    try {
      const redisCache = new RedisCache(env.REDIS_URL);
      await redisCache.connect();
      cacheInstance = redisCache;
      logger.info('Connected to Redis cache and Socket.IO adapter backend');
      return cacheInstance;
    } catch (err) {
      logger.warn({ err }, 'Redis unavailable; falling back to in-memory cache (single-node mode)');
    }
  } else {
    logger.info('REDIS_URL not configured; using in-memory presence/cache (single-node mode)');
  }
  cacheInstance = new MemoryCache();
  return cacheInstance;
}

export function getCache(): CacheBackend {
  return cacheInstance;
}
