import type { Context } from 'hono'
import { RegistryError, type Registry, type ScopeKind, type WorkspaceContext } from '../store/registry.js'

/** HTTP status for a registry error code. */
export function errorStatus(code: string): number {
  if (code === 'NOT_FOUND' || code === 'WORKSPACE_NOT_FOUND') return 404
  if (code === 'WORKSPACE_NOT_EMPTY' || code === 'CONFIRMATION_REQUIRED') return 409
  return 400
}

/** The validated-context carrier for this request (active workspace header). */
export async function workspaceContext(registry: Registry, c: Context): Promise<WorkspaceContext> {
  const workspaceId = c.get('workspaceId') as string | undefined
  if (!workspaceId) return {}
  const ws = await registry.getWorkspaceById(workspaceId)
  if (!ws) throw new RegistryError('WORKSPACE_NOT_FOUND', `Workspace not found: ${workspaceId}`)
  return { workspaceId }
}

export function callerUsername(c: Context): string {
  return (c.get('username') as string | undefined) ?? 'anonymous'
}

/** Parses `?scopeKind=global|workspace|available`; undefined when absent/invalid handled by caller. */
export function parseScopeKind(raw: string | undefined): ScopeKind | undefined | null {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'global' || raw === 'workspace' || raw === 'available') return raw
  return null
}

/** True when an error is a RegistryError (mapped to its code/status). */
export function isRegistryError(err: unknown): err is RegistryError {
  return err instanceof RegistryError
}
