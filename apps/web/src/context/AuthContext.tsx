import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { AuthUser } from '../types';
import { apiFetch, getAccessToken, setAuthTokens, tryRefreshToken, WS_URL } from '../lib/api';
import { BairiyaSignalStore } from '../crypto/signalStore';
import { ensureDevicePreKeys } from '../crypto/e2ee';

interface AuthContextValue {
  user: AuthUser | null;
  deviceId: string | null;
  identityKeyPub: string | null;
  loading: boolean;
  socket: Socket | null;
  signalStore: BairiyaSignalStore | null;
  isConnected: boolean;
  loginSuccess: (data: { accessToken: string; csrfToken: string; deviceId: string; user: AuthUser }) => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  updateUserLocal: (patch: Partial<AuthUser>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [identityKeyPub, setIdentityKeyPub] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const storeRef = useRef<BairiyaSignalStore | null>(null);

  const setupCryptoForDevice = useCallback(async (uId: string, devId: string) => {
    const store = new BairiyaSignalStore(`${uId}:${devId}`);
    storeRef.current = store;
    try {
      const stock = await apiFetch<{ remainingOneTimePreKeys: number }>('/api/keys/stock');
      const needsReplenish = stock.remainingOneTimePreKeys < 5;
      const { identityKeyPub: pub } = await ensureDevicePreKeys(
        store,
        devId,
        async (bundle) => {
          await apiFetch('/api/keys/bundle', {
            method: 'POST',
            body: JSON.stringify(bundle),
          });
        },
        needsReplenish
      );
      setIdentityKeyPub(pub);
    } catch (err) {
      console.warn('Could not initialize device pre-keys:', err);
    }
  }, []);

  const connectSocket = useCallback((token: string) => {
    const s = io(WS_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    s.on('connect', () => setIsConnected(true));
    s.on('disconnect', () => setIsConnected(false));
    s.on('device:revoked', () => {
      setAuthTokens(null, null);
      setUser(null);
      setDeviceId(null);
      s.disconnect();
    });
    s.on('account:suspended', () => {
      setAuthTokens(null, null);
      setUser(null);
      s.disconnect();
    });

    setSocket(s);
    return s;
  }, []);

  const refreshMe = useCallback(async () => {
    const data = await apiFetch<{ user: AuthUser; deviceId: string }>('/api/auth/me');
    setUser(data.user);
    setDeviceId(data.deviceId);
  }, []);

  const loginSuccess = useCallback(
    async (data: { accessToken: string; csrfToken: string; deviceId: string; user: AuthUser }) => {
      setAuthTokens(data.accessToken, data.csrfToken);
      setUser(data.user);
      setDeviceId(data.deviceId);
      if (socket) socket.disconnect();
      connectSocket(data.accessToken);
      // Generate & upload Signal pre-keys in the background so login/signup navigates instantaneously
      void setupCryptoForDevice(data.user.id, data.deviceId);
    },
    [connectSocket, setupCryptoForDevice, socket]
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' }, false);
    } catch {
      // ignore
    }
    if (socket) {
      socket.disconnect();
      setSocket(null);
    }
    setAuthTokens(null, null);
    setUser(null);
    setDeviceId(null);
    setIsConnected(false);
    setIdentityKeyPub(null);
  }, [socket]);

  const updateUserLocal = useCallback((patch: Partial<AuthUser>) => {
    setUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  // Bootstrap session from HttpOnly refresh cookie
  useEffect(() => {
    let activeSocket: Socket | null = null;
    let mounted = true;
    (async () => {
      try {
        const refreshedToken = await tryRefreshToken();
        if (!mounted) return;
        if (!refreshedToken) {
          setLoading(false);
          return;
        }
        const me = await apiFetch<{ user: AuthUser; deviceId: string }>('/api/auth/me');
        if (!mounted) return;
        setUser(me.user);
        setDeviceId(me.deviceId);
        await setupCryptoForDevice(me.user.id, me.deviceId);
        activeSocket = connectSocket(getAccessToken() || refreshedToken);
      } catch {
        setUser(null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
      activeSocket?.disconnect();
    };
  }, [connectSocket, setupCryptoForDevice]);

  return (
    <AuthContext.Provider
      value={{
        user,
        deviceId,
        identityKeyPub,
        loading,
        socket,
        signalStore: storeRef.current,
        isConnected,
        loginSuccess,
        logout,
        refreshMe,
        updateUserLocal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
