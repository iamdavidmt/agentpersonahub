import type { AssetScopeFields, Workspace } from '@agenthub/shared'
import { api } from '@/api/client.js'

/** Workspaces for selectors/labels; failures degrade to an empty list. */
export async function fetchWorkspaces(): Promise<Workspace[]> {
  try {
    const list = await api.get<Workspace[]>('/workspaces')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function workspaceNameMap(workspaces: Workspace[]): Map<string, string> {
  return new Map(workspaces.map((w) => [w.id, w.name]))
}

/** Human ownership label: "Global" or the owning workspace's name. */
export function scopeLabel(
  asset: AssetScopeFields,
  names?: Map<string, string>,
): string {
  if (asset.scope === 'workspace' && asset.workspaceId) {
    return names?.get(asset.workspaceId) ?? 'Workspace'
  }
  return 'Global'
}
