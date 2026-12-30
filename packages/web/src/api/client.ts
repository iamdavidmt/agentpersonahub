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

/**
 * Active workspace context, mirroring the username pattern: the selected
 * workspace id is stored in localStorage and sent as the `X-Workspace-Id`
 * header on every request. The server validates it and confines listings
 * and reads to global assets plus that workspace's. Empty = global library.
 */
export const WORKSPACE_STORAGE_KEY = 'agenthub_workspace_id'

export function currentWorkspaceId(): string | undefined {
  try {
    const stored = localStorage.getItem(WORKSPACE_STORAGE_KEY)?.trim()
    return stored ? stored : undefined
  } catch {
    return undefined
  }
}

export function setWorkspaceId(workspaceId: string): void {
  const value = workspaceId.trim()
  try {
    if (value) localStorage.setItem(WORKSPACE_STORAGE_KEY, value)
    else localStorage.removeItem(WORKSPACE_STORAGE_KEY)
  } catch {
    // Storage unavailable — requests simply run in the global context.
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
      ...(currentWorkspaceId() ? { 'X-Workspace-Id': currentWorkspaceId() } : {}),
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
  postBinary: <T>(path: string, body: ArrayBuffer | Uint8Array, contentType = 'application/zip') =>
    request<T>(path, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: body as BodyInit,
    }),
  put: <T>(path: string, body: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}
