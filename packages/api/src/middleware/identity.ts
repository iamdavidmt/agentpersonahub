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
export const WORKSPACE_HEADER = 'x-workspace-id'

declare module 'hono' {
  interface ContextVariableMap {
    username: string
    workspaceId: string | undefined
  }
}

export function usernameFromHeader(value: string | undefined): string {
  const trimmed = value?.trim().slice(0, 64)
  return trimmed ? trimmed : ANONYMOUS_USERNAME
}

/**
 * The caller's active workspace, declared with the `X-Workspace-Id` header
 * (the same self-declared pattern as `X-Username`). Handlers pass it to the
 * registry as the workspace context, where it is validated against stored
 * workspace records before any scoped asset/knowledge is served — a caller
 * cannot reach another workspace's assets or knowledge by guessing an id
 * while operating in a different (or no) workspace.
 */
export function workspaceIdFromHeader(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export async function identityMiddleware(c: Context, next: Next): Promise<void> {
  c.set('username', usernameFromHeader(c.req.header(USERNAME_HEADER)))
  c.set('workspaceId', workspaceIdFromHeader(c.req.header(WORKSPACE_HEADER)))
  await next()
}
