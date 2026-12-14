// Absolute (host dev: http://localhost:3001) or relative same-origin
// (Docker/Caddy: "/api", proxied to the api service) — both work with the
// `${BASE_URL}${path}` fetches below. Unset/empty falls back to the host-dev
// direct API port.
const configuredBaseUrl = import.meta.env['VITE_API_URL']?.trim()
const BASE_URL = configuredBaseUrl ? configuredBaseUrl.replace(/\/+$/, '') : 'http://localhost:3001'

/**
 * Caller identity: there are no accounts or authentication. The web UI asks
 * for a self-declared username (stored in localStorage, editable in the nav)
 * and sends it as the `X-Username` header on every request. The API stamps
 * it as creator on created items and records it in the audit log.
 */
export const USERNAME_STORAGE_KEY = 'agenthub_username'
export const DEFAULT_USERNAME = 'localdev'

export function currentUsername(): string {
  try {
    const stored = localStorage.getItem(USERNAME_STORAGE_KEY)?.trim().slice(0, 64)
    return stored ? stored : DEFAULT_USERNAME
  } catch {
    return DEFAULT_USERNAME
  }
}

export function setUsername(username: string): void {
  const value = username.trim().slice(0, 64) || DEFAULT_USERNAME
  try {
    localStorage.setItem(USERNAME_STORAGE_KEY, value)
  } catch {
    // Storage unavailable — the header simply falls back to the default.
  }
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Username': currentUsername(),
      ...options.headers,
    },
  })

  if (!res.ok) {
    const error = await res.json().catch(() => ({ code: 'UNKNOWN', message: res.statusText }))
    throw new ApiError(res.status, error.code, error.message)
  }

  return res.json() as Promise<T>
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}
