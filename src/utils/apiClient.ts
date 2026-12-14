import type { AuthSessionResponse } from '../types/lab';

// In-memory access token cache (browser persistence uses HttpOnly access + refresh cookies)
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;
let sessionRefreshHandler: ((session: AuthSessionResponse) => void) | null = null;
let pendingRefreshPromise: Promise<AuthSessionResponse | null> | null = null;

export function setApiAuthToken(token: string | null): void {
  authToken = token;
}

export function getApiAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function setSessionRefreshHandler(
  handler: ((session: AuthSessionResponse) => void) | null
): void {
  sessionRefreshHandler = handler;
}

export async function refreshAuthSession(): Promise<AuthSessionResponse | null> {
  if (pendingRefreshPromise) {
    return pendingRefreshPromise;
  }

  pendingRefreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh/', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        return null;
      }
      const data = (await res.json()) as AuthSessionResponse;
      if (!data.token || !data.user) {
        return null;
      }
      authToken = data.token;
      sessionRefreshHandler?.(data);
      return data;
    } catch {
      return null;
    } finally {
      pendingRefreshPromise = null;
    }
  })();

  return pendingRefreshPromise;
}

export async function restoreAuthSession(): Promise<AuthSessionResponse | null> {
  try {
    const res = await fetch('/api/auth/me/', {
      method: 'GET',
      credentials: 'include',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
    });
    if (res.ok) {
      const data = (await res.json()) as AuthSessionResponse;
      if (data.token && data.user) {
        authToken = data.token;
        return data;
      }
    }
    if (res.status === 401) {
      return await refreshAuthSession();
    }
    return null;
  } catch {
    return null;
  }
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const buildHeaders = (tokenOverride?: string | null): Headers => {
    const headers = new Headers(init.headers || {});
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'XMLHttpRequest');
    }
    const activeToken = tokenOverride !== undefined ? tokenOverride : authToken;
    if (activeToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    } else if (tokenOverride && headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${tokenOverride}`);
    }
    return headers;
  };

  const urlStr = typeof input === 'string' ? input : input.toString();
  const isPublicAuthEndpoint =
    urlStr.includes('/api/auth/login') ||
    urlStr.includes('/api/auth/register') ||
    urlStr.includes('/api/auth/bootstrap-operator') ||
    urlStr.includes('/api/auth/refresh');

  const res = await fetch(input, {
    ...init,
    credentials: init.credentials ?? 'include',
    headers: buildHeaders(),
  });

  if (res.status === 401 && !isPublicAuthEndpoint) {
    const refreshed = await refreshAuthSession();
    if (refreshed?.token) {
      return fetch(input, {
        ...init,
        credentials: init.credentials ?? 'include',
        headers: buildHeaders(refreshed.token),
      });
    }
    if (unauthorizedHandler) {
      unauthorizedHandler();
    }
  }

  return res;
}
