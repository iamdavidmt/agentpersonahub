import { Hono } from 'hono'
import { RegistryError, type Registry } from '../store/registry.js'
import { callerUsername, errorStatus, workspaceContext } from './scope.js'

function str(body: Record<string, unknown>, key: string): string | undefined {
  return typeof body[key] === 'string' ? (body[key] as string) : undefined
}

async function jsonBody(c: { req: { json: <T>() => Promise<T> } }): Promise<Record<string, unknown>> {
  return c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
}

/** Instructions are workspace context: only served inside that workspace. */
function visibleWorkspace<T extends { id: string; instructions?: string }>(ws: T, activeWorkspaceId: string | undefined): T {
  if (activeWorkspaceId === ws.id) return ws
  const copy = { ...ws }
  delete copy.instructions
  return copy
}

/**
 * Workspace CRUD, context and knowledge.
 *
 * Workspace records themselves are management data (listed so callers can
 * switch context) — but their instructions are context and are stripped
 * unless the caller is operating inside that workspace. The agent-facing
 * surface — `/context` and knowledge reads — is only served inside that
 * workspace's validated context (`X-Workspace-Id`), never to a global or
 * other-workspace caller.
 */
export function createWorkspaceRoutes(registry: Registry): Hono {
  const routes = new Hono()

  // GET /workspaces — all workspaces with asset/knowledge counts.
  routes.get('/', async (c) => {
    const active = (await workspaceContext(registry, c)).workspaceId
    const workspaces = await registry.listWorkspaces()
    const withCounts = await Promise.all(workspaces.map(async (ws) => {
      const overview = await registry.getWorkspaceOverview(ws.id)
      return {
        ...visibleWorkspace(ws, active),
        agentCount: overview?.counts.agents ?? 0,
        skillCount: overview?.counts.skills ?? 0,
        knowledgeCount: overview?.counts.knowledgeDocuments ?? 0,
      }
    }))
    return c.json(withCounts)
  })

  // POST /workspaces
  routes.post('/', async (c) => {
    const body = await jsonBody(c)
    const name = str(body, 'name')?.trim() ?? ''
    if (!name) return c.json({ code: 'VALIDATION_ERROR', message: 'name is required.' }, 400)
    try {
      const ws = await registry.createWorkspace(callerUsername(c), {
        name,
        description: str(body, 'description'),
        instructions: str(body, 'instructions'),
        icon: str(body, 'icon'),
      })
      return c.json(ws, 201)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      throw err
    }
  })

  // GET /workspaces/:id
  routes.get('/:id', async (c) => {
    const ws = await registry.getWorkspaceById(c.req.param('id')!)
    if (!ws) return c.json({ code: 'NOT_FOUND', message: 'Workspace not found.' }, 404)
    return c.json(visibleWorkspace(ws, (await workspaceContext(registry, c)).workspaceId))
  })

  // PUT /workspaces/:id
  routes.put('/:id', async (c) => {
    const body = await jsonBody(c)
    try {
      const updated = await registry.updateWorkspace(c.req.param('id')!, callerUsername(c), {
        name: str(body, 'name'),
        description: str(body, 'description'),
        instructions: str(body, 'instructions'),
        icon: str(body, 'icon'),
      })
      if (!updated) return c.json({ code: 'NOT_FOUND', message: 'Workspace not found.' }, 404)
      return c.json(updated)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      throw err
    }
  })

  // DELETE /workspaces/:id?confirm=true&cascade=true — safe deletion:
  // confirmation always required; cascade required while assets/knowledge
  // remain. Scoped assets are deleted with the workspace, never globalised.
  routes.delete('/:id', async (c) => {
    const truthy = (v: string | undefined) => v === 'true' || v === '1'
    try {
      const result = await registry.deleteWorkspace(c.req.param('id')!, callerUsername(c), {
        confirm: truthy(c.req.query('confirm')),
        cascade: truthy(c.req.query('cascade')),
      })
      if (!result) return c.json({ code: 'NOT_FOUND', message: 'Workspace not found.' }, 404)
      return c.json({ message: 'Workspace deleted.', ...result })
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      throw err
    }
  })

  // GET /workspaces/:id/overview — the workspace's own personas/skills/knowledge.
  routes.get('/:id/overview', async (c) => {
    const overview = await registry.getWorkspaceOverview(c.req.param('id')!)
    if (!overview) return c.json({ code: 'NOT_FOUND', message: 'Workspace not found.' }, 404)
    return c.json({ ...overview, workspace: visibleWorkspace(overview.workspace, (await workspaceContext(registry, c)).workspaceId) })
  })

  // GET /workspaces/:id/context — instructions + knowledge, only inside this workspace.
  routes.get('/:id/context', async (c) => {
    const ctx = await registry.getWorkspaceContext(c.req.param('id')!, await workspaceContext(registry, c))
    if (!ctx) return c.json({ code: 'NOT_FOUND', message: 'Workspace context not found.' }, 404)
    return c.json(ctx)
  })

  // ─── Knowledge documents ────────────────────────────────────────────────

  routes.get('/:id/knowledge', async (c) => {
    const ws = await registry.getWorkspaceById(c.req.param('id')!)
    if (!ws || (await workspaceContext(registry, c)).workspaceId !== ws.id) {
      return c.json({ code: 'NOT_FOUND', message: 'Workspace not found.' }, 404)
    }
    return c.json(await registry.listKnowledgeDocuments(ws.id, await workspaceContext(registry, c)))
  })

  routes.post('/:id/knowledge', async (c) => {
    const body = await jsonBody(c)
    const title = str(body, 'title')?.trim() ?? ''
    if (!title) return c.json({ code: 'VALIDATION_ERROR', message: 'title is required.' }, 400)
    try {
      const doc = await registry.createKnowledgeDocument(callerUsername(c), c.req.param('id')!, {
        title,
        content: str(body, 'content') ?? '',
      }, await workspaceContext(registry, c))
      return c.json(doc, 201)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      throw err
    }
  })

  routes.get('/:id/knowledge/:documentId', async (c) => {
    const doc = await registry.getKnowledgeDocumentById(c.req.param('documentId')!, await workspaceContext(registry, c))
    if (!doc || doc.workspaceId !== c.req.param('id')) {
      return c.json({ code: 'NOT_FOUND', message: 'Knowledge document not found.' }, 404)
    }
    return c.json(doc)
  })

  routes.put('/:id/knowledge/:documentId', async (c) => {
    const body = await jsonBody(c)
    try {
      const doc = await registry.updateKnowledgeDocument(c.req.param('documentId')!, callerUsername(c), {
        title: str(body, 'title'),
        content: str(body, 'content'),
      }, await workspaceContext(registry, c))
      if (!doc || doc.workspaceId !== c.req.param('id')) {
        return c.json({ code: 'NOT_FOUND', message: 'Knowledge document not found.' }, 404)
      }
      return c.json(doc)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      throw err
    }
  })

  routes.delete('/:id/knowledge/:documentId', async (c) => {
    const ok = await registry.deleteKnowledgeDocument(
      c.req.param('documentId')!, callerUsername(c), await workspaceContext(registry, c),
    )
    if (!ok) return c.json({ code: 'NOT_FOUND', message: 'Knowledge document not found.' }, 404)
    return c.json({ message: 'Knowledge document deleted.' })
  })

  return routes
}
