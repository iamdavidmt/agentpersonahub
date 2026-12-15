import { Hono } from 'hono'
import type { Registry } from '../store/registry.js'

/**
 * GET /audit — the audit log: one entry per successful agent/skill mutation
 * recording the self-declared username that performed it, newest first.
 * Optional filters: ?username=&entityType=agent|skill&limit= (default 100,
 * clamped to 1..500).
 */
export function createAuditRoutes(registry: Registry): Hono {
  const routes = new Hono()

  routes.get('/', async (c) => {
    const rawLimit = Number.parseInt(c.req.query('limit') ?? '', 10)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(rawLimit, 500)
      : 100
    const entityTypeRaw = c.req.query('entityType')
    const entityType = entityTypeRaw === 'agent' || entityTypeRaw === 'skill'
      || entityTypeRaw === 'workspace' || entityTypeRaw === 'knowledge'
      ? entityTypeRaw
      : undefined
    const entries = await registry.listAuditEntries({
      username: c.req.query('username') || undefined,
      entityType,
      limit,
    })
    return c.json(entries)
  })

  return routes
}
