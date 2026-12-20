import { Hono } from 'hono'
import { parseRevisionRef, RegistryError, type Registry } from '../store/registry.js'
import { callerUsername, errorStatus, parseScopeKind, workspaceContext } from './scope.js'
import { exportSkillBundle, importSkillBundle, zipStore, type LicenceId, type SkillFile } from '@agenthub/shared'

export function createSkillRoutes(registry: Registry): Hono {
  const routes = new Hono()

  // GET /skills — all items by default; ?scope=mine lists items created
  // with the caller's username; ?username=<creator> lists one creator's items.
  routes.get('/', async (c) => {
    const scope = c.req.query('scope')
    const username = callerUsername(c)
    const creator = c.req.query('username')
    const scopeKind = parseScopeKind(c.req.query('scopeKind'))
    if (scopeKind === null) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid scopeKind. Use global, workspace or available.' }, 400)
    }
    const skills = await registry.listSkills({
      ...(scope === 'mine' ? { username } : creator ? { username: creator } : {}),
      search: c.req.query('search'),
      tag: c.req.query('tag'),
      category: c.req.query('category'),
      ...(scopeKind ? { scopeKind } : {}),
      ...(c.req.query('workspaceId') ? { workspaceId: c.req.query('workspaceId') } : {}),
    }, await workspaceContext(registry, c))
    return c.json(skills)
  })

  // GET /skills/:id/revisions — revision history (version-on-save), readable
  // by any caller: anyone viewing a skill may reference its revisions.
  // Registered before /:username/:slug so "revisions" is not captured as a slug.
  routes.get('/:id/revisions', async (c) => {
    const id = c.req.param('id')!
    const skill = await registry.getSkillById(id, await workspaceContext(registry, c))
    if (!skill) {
      return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    }
    return c.json(await registry.listSkillRevisions(id))
  })

  // GET /skills/:id/export — portable skill bundle (JSON) or zip
  routes.get('/:id/export', async (c) => {
    const skill = await registry.getSkillById(c.req.param('id')!, await workspaceContext(registry, c))
    if (!skill) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    const bundle = exportSkillBundle(skill)
    const format = c.req.query('format') ?? 'json'
    if (format === 'zip') {
      return new Response(zipStore(bundle.files), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${skill.slug}-skill.zip"`,
        },
      })
    }
    if (format === 'markdown') {
      return c.text(bundle.files['SKILL.md'] ?? '', 200, { 'Content-Type': 'text/markdown; charset=utf-8' })
    }
    return c.json(bundle)
  })

  // POST /skills/import — create a skill from a portable skill bundle
  routes.post('/import', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const files = body['files']
    if (!files || typeof files !== 'object' || Array.isArray(files)) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'files is required and must be an object mapping paths to contents.' }, 400)
    }
    try {
      const imported = importSkillBundle(files as Record<string, string>)
      const skill = await registry.createSkill(callerUsername(c), {
        name: imported.name,
        description: imported.description,
        instructions: imported.instructions,
        tags: imported.tags,
        category: imported.category as never,
        compatibilityNotes: imported.compatibilityNotes,
        licence: imported.licence as never,
        files: imported.files,
        scope: body['scope'] as never,
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
      }, await workspaceContext(registry, c))
      return c.json(skill, 201)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      if (err instanceof Error) return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      throw err
    }
  })
  // GET /skills/:username/:slug
  routes.get('/:username/:slug', async (c) => {
    const { username, slug } = c.req.param()
    if (!username || !slug) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    const skill = await registry.getSkillBySlug(username, slug, await workspaceContext(registry, c))
    if (!skill) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    return c.json(skill)
  })

  // GET /skills/:username/:slug/:revisionRef — the skill at a referenced
  // revision: 'latest' (or v<n>/<n>) for an immutable snapshot.
  routes.get('/:username/:slug/:revisionRef', async (c) => {
    const { username, slug, revisionRef: rawRef } = c.req.param()
    if (!username || !slug || !rawRef) {
      return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    }
    const revisionRef = parseRevisionRef(rawRef)
    if (!revisionRef) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid revision reference.' }, 400)
    }
    const skill = await registry.getSkillAtRevision(username, slug, revisionRef, await workspaceContext(registry, c))
    if (!skill) return c.json({ code: 'NOT_FOUND', message: 'Skill revision not found.' }, 404)
    return c.json(skill)
  })

  // POST /skills — the caller's username (X-Username header) is recorded as creator
  routes.post('/', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const name = typeof body['name'] === 'string' ? body['name'].trim() : ''
    const description = typeof body['description'] === 'string' ? body['description'].trim() : ''
    if (!name || !description) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'name and description are required.' }, 400)
    }
    try {
      const skill = await registry.createSkill(callerUsername(c), {
        name,
        description,
        scope: body['scope'] as never,
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        instructions: typeof body['instructions'] === 'string' ? body['instructions'] : undefined,
        tags: Array.isArray(body['tags']) ? (body['tags'] as string[]) : undefined,
        category: body['category'] as never,
        compatibilityNotes:
          typeof body['compatibilityNotes'] === 'string' ? body['compatibilityNotes'] : undefined,
        licence: body['licence'] as LicenceId | undefined,
        files: Array.isArray(body['files']) ? (body['files'] as SkillFile[]) : undefined,
      }, await workspaceContext(registry, c))
      return c.json(skill, 201)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      if (err instanceof Error) {
        return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      }
      throw err
    }
  })

  // POST /skills/:id/clone — clone into a workspace as an independent copy
  routes.post('/:id/clone', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    try {
      const clone = await registry.cloneSkill(c.req.param('id')!, callerUsername(c), {
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        name: typeof body['name'] === 'string' ? body['name'] : undefined,
      }, await workspaceContext(registry, c))
      if (!clone) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
      return c.json(clone, 201)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      throw err
    }
  })

  // PUT /skills/:id — any caller may update; the caller username is audit-logged
  routes.put('/:id', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    try {
      const updated = await registry.updateSkill(c.req.param('id')!, callerUsername(c), body as never, await workspaceContext(registry, c))
      if (!updated) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
      return c.json(updated)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      if (err instanceof Error && err.message.includes('file')) {
        return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      }
      throw err
    }
  })


  // DELETE /skills/:id — any caller may delete; the caller username is audit-logged
  routes.delete('/:id', async (c) => {
    const ok = await registry.deleteSkill(c.req.param('id')!, callerUsername(c), await workspaceContext(registry, c))
    if (!ok) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    return c.json({ message: 'Skill deleted.' })
  })

  return routes
}
