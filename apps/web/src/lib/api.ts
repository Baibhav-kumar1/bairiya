const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(/\/+$/, '');
const CSRF_STORAGE_KEY = 'bairiya_csrf_token';

let accessToken: string | null = null;
let csrfToken: string | null = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(CSRF_STORAGE_KEY) : null;
let refreshPromise: Promise<string | null> | null = null;

export function resolveAssetUrl(url?: string | null): string | null | undefined {
  if (!url) return url;
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  return API_BASE ? `${API_BASE}${url}` : url;
}

export function setAuthTokens(access: string | null, csrf?: string | null) {
  accessToken = access;
  if (csrf !== undefined) {
    csrfToken = csrf;
    if (typeof sessionStorage !== 'undefined') {
      if (csrf) sessionStorage.setItem(CSRF_STORAGE_KEY, csrf);
      else sessionStorage.removeItem(CSRF_STORAGE_KEY);
    }
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(^| )${name}=([^;]+)`));
  return match ? decodeURIComponent(match[2]) : null;
}

export async function tryRefreshToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const csrf = csrfToken || getCookie('bairiya_csrf');
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        },
      });
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const data = await res.json();
      setAuthTokens(data.accessToken, data.csrfToken);
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {},
  retry = true
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const csrf = csrfToken || getCookie('bairiya_csrf');
  if (csrf && path.includes('/auth/')) {
    headers.set('X-CSRF-Token', csrf);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (
    res.status === 401 &&
    retry &&
    !path.includes('/auth/login') &&
    !path.includes('/auth/refresh') &&
    !path.includes('/auth/account') &&
    !path.includes('/auth/2fa/disable')
  ) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      return apiFetch<T>(path, options, false);
    }
  }

  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      msg = body.error || msg;
    } catch {
      // ignore
    }
    throw new ApiError(msg, res.status);
  }

  return (await res.json()) as T;
}

export async function apiUploadWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress?: (pct: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}${path}`);
    xhr.withCredentials = true;
    if (accessToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText) as T);
      } else {
        try {
          reject(new ApiError(JSON.parse(xhr.responseText).error || 'Upload failed', xhr.status));
        } catch {
          reject(new ApiError('Upload failed', xhr.status));
        }
      }
    };
    xhr.onerror = () => reject(new ApiError('Network error during upload', 0));
    xhr.send(formData);
  });
}

export async function apiDownloadWithProgress(
  path: string,
  onProgress?: (pct: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    credentials: 'include',
  });
  if (!res.ok) throw new ApiError('Download failed', res.status);
  const total = Number(res.headers.get('Content-Length') || 0);
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onProgress?.(100);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress?.(Math.min(100, Math.round((loaded / total) * 100)));
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged.buffer;
}

export const WS_URL = (import.meta.env.VITE_WS_URL as string | undefined) || undefined;
