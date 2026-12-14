import type { Context, Next } from 'hono'

/**
 * Caller identity without authentication.
 *
 * There are no accounts: callers (people via the web UI, AI agents via MCP
 * or REST) simply declare who they are with the `X-Username` header. The
 * value is recorded as the creator of items they create and in the audit
 * log for every mutation they make. It is self-declared identification for
 * attribution — it is not verified and grants no permissions.
 */
export const USERNAME_HEADER = 'x-username'
export const ANONYMOUS_USERNAME = 'anonymous'

declare module 'hono' {
  interface ContextVariableMap {
    username: string
  }
}

export function usernameFromHeader(value: string | undefined): string {
  const trimmed = value?.trim().slice(0, 64)
  return trimmed ? trimmed : ANONYMOUS_USERNAME
}

export async function identityMiddleware(c: Context, next: Next): Promise<void> {
  c.set('username', usernameFromHeader(c.req.header(USERNAME_HEADER)))
  await next()
}
