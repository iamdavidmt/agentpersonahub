import { Hono } from 'hono'
import { parseRevisionRef, RegistryError, type Registry } from '../store/registry.js'
import { callerUsername, errorStatus, parseScopeKind, workspaceContext } from './scope.js'
import {
  PersonaImportError,
  exportPersonaBundle,
  importPersonaBundle,
  personaExportSourceFromRecord,
  zipPersonaBundle,
  type LicenceId,
  type PersonaExportFormat,
} from '@agenthub/shared'

export function createPersonaRoutes(registry: Registry): Hono {
  const routes = new Hono()

  // GET /personas — all items by default; ?scope=mine lists items created
  // with the caller's username; ?username=<creator> lists one creator's items.
  routes.get('/', async (c) => {
    const scope = c.req.query('scope')
    const username = callerUsername(c)
    const creator = c.req.query('username')
    const scopeKind = parseScopeKind(c.req.query('scopeKind'))
    if (scopeKind === null) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid scopeKind. Use global, workspace or available.' }, 400)
    }
    const agents = await registry.listPersonas({
      ...(scope === 'mine' ? { username } : creator ? { username: creator } : {}),
      search: c.req.query('search'),
      tag: c.req.query('tag'),
      category: c.req.query('category'),
      ...(scopeKind ? { scopeKind } : {}),
      ...(c.req.query('workspaceId') ? { workspaceId: c.req.query('workspaceId') } : {}),
    }, await workspaceContext(registry, c))
    return c.json(agents)
  })

  // GET /personas/:id/revisions — revision history (version-on-save), readable
  // by any caller: anyone viewing an agent may reference its revisions.
  // Registered before /:username/:slug so "revisions" is not captured as a slug.
  routes.get('/:id/revisions', async (c) => {
    const id = c.req.param('id')!
    const agent = await registry.getPersonaById(id, await workspaceContext(registry, c))
    if (!agent) {
      return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
    }
    return c.json(await registry.listPersonaRevisions(id))
  })

  // GET /personas/:id/persona/export?format=bundle|markdown|manifest|manifest-yaml|zip|opencode|openclaw|kilo&revision=latest|<n>
  routes.get('/:id/persona/export', async (c) => {
    const id = c.req.param('id')!
    const revisionRef = parseRevisionRef(c.req.query('revision'))
    if (!revisionRef) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid revision reference.' }, 400)
    }
    const raw = await registry.getPersonaRevisionById(id, revisionRef, await workspaceContext(registry, c))
    if (!raw) {
      return c.json({ code: 'NOT_FOUND', message: 'Persona revision not found.' }, 404)
    }

    const source = personaExportSourceFromRecord(raw)
    const format = c.req.query('format')
    const bundleFormat: PersonaExportFormat =
      format === 'opencode' || format === 'openclaw' || format === 'kilo' ? format : 'universal'
    const bundle = exportPersonaBundle(source, bundleFormat)

    if (format === 'markdown') {
      return c.text(bundle.files['persona.md']!, 200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${raw.slug}-persona.md"`,
      })
    }
    if (format === 'manifest-yaml') {
      return c.text(bundle.manifestYaml, 200, {
        'Content-Type': 'text/yaml; charset=utf-8',
        'Content-Disposition': `attachment; filename="${raw.slug}-manifest.yaml"`,
      })
    }
    if (format === 'zip') {
      const zip = zipPersonaBundle(bundle.files)
      return c.body(new Uint8Array(zip) as never, 200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${raw.slug}-persona.zip"`,
      })
    }
    if (format === 'manifest') return c.json(bundle.manifest)
    return c.json(bundle)
  })

  // GET /personas/:username/:slug
  routes.get('/:username/:slug', async (c) => {
    const { username, slug } = c.req.param()
    if (!username || !slug) return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
    const agent = await registry.getPersonaBySlug(username, slug, await workspaceContext(registry, c))
    if (!agent) return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
    return c.json(agent)
  })

  // GET /personas/:username/:slug/:revisionRef — the agent at a referenced
  // revision: 'latest' (or v<n>/<n>) for an immutable snapshot. Registered
  // after /:id/persona/export so "export" is never captured as a revision.
  routes.get('/:username/:slug/:revisionRef', async (c) => {
    const { username, slug, revisionRef: rawRef } = c.req.param()
    if (!username || !slug || !rawRef) {
      return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
    }
    const revisionRef = parseRevisionRef(rawRef)
    if (!revisionRef) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid revision reference.' }, 400)
    }
    const agent = await registry.getPersonaAtRevision(username, slug, revisionRef, await workspaceContext(registry, c))
    if (!agent) return c.json({ code: 'NOT_FOUND', message: 'Persona revision not found.' }, 404)
    return c.json(agent)
  })

  // POST /personas/import — create a persona from a portable persona bundle
  routes.post('/import', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    let files: Record<string, string> | undefined
    if (body['manifest'] && typeof body['manifest'] === 'object') {
      files = { 'manifest.json': JSON.stringify(body['manifest']) }
    } else if (typeof body['markdown'] === 'string') {
      files = { 'persona.md': body['markdown'] }
    } else if (body['files'] && typeof body['files'] === 'object' && !Array.isArray(body['files'])) {
      files = Object.fromEntries(
        Object.entries(body['files'] as Record<string, unknown>)
          .filter(([, v]) => typeof v === 'string'),
      ) as Record<string, string>
    }
    if (!files) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Provide files, markdown, or manifest.' }, 400)
    }
    let imported
    try {
      imported = importPersonaBundle(files)
    } catch (err) {
      if (err instanceof PersonaImportError) {
        return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      }
      throw err
    }
    try {
      const agent = await registry.createPersona(callerUsername(c), {
        name: imported.name,
        description: imported.description,
        scope: body['scope'] as never,
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        readme: imported.readme,
        avatarUrl: imported.avatarUrl,
        persona: imported.persona,
        skills: imported.skills,
        systemInstructions: imported.systemInstructions,
        useCases: imported.useCases,
        tags: imported.tags,
        category: imported.category as never,
        supportedRuntimes: imported.supportedRuntimes,
        licence: imported.licence as LicenceId | undefined,
      }, await workspaceContext(registry, c))
      return c.json(agent, 201)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      throw err
    }
  })

  // POST /personas — the caller's username (X-Username header) is recorded as creator
  routes.post('/', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const name = typeof body['name'] === 'string' ? body['name'].trim() : ''
    const description = typeof body['description'] === 'string' ? body['description'].trim() : ''
    if (!name || !description) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'name and description are required.' }, 400)
    }
    try {
      const agent = await registry.createPersona(callerUsername(c), {
        name,
        description,
        scope: body['scope'] as never,
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        readme: typeof body['readme'] === 'string' ? body['readme'] : undefined,
        avatarUrl: typeof body['avatarUrl'] === 'string' ? body['avatarUrl'] : undefined,
        persona: body['persona'] as never,
        skills: Array.isArray(body['skills']) ? (body['skills'] as never) : undefined,
        systemInstructions:
          typeof body['systemInstructions'] === 'string' ? body['systemInstructions'] : undefined,
        useCases: Array.isArray(body['useCases']) ? (body['useCases'] as string[]) : undefined,
        tags: Array.isArray(body['tags']) ? (body['tags'] as string[]) : undefined,
        category: body['category'] as never,
        supportedRuntimes: Array.isArray(body['supportedRuntimes'])
          ? (body['supportedRuntimes'] as string[])
          : undefined,
        licence: body['licence'] as LicenceId | undefined,
      }, await workspaceContext(registry, c))
      return c.json(agent, 201)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      throw err
    }
  })

  // POST /personas/:id/clone — clone into a workspace as an independent copy
  // with source provenance; the destination defaults to the active workspace.
  routes.post('/:id/clone', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    try {
      const clone = await registry.clonePersona(c.req.param('id')!, callerUsername(c), {
        workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        name: typeof body['name'] === 'string' ? body['name'] : undefined,
      }, await workspaceContext(registry, c))
      if (!clone) return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
      return c.json(clone, 201)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      throw err
    }
  })

  // PUT /personas/:id — any caller may update; the caller username is audit-logged
  routes.put('/:id', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    try {
      const updated = await registry.updatePersona(c.req.param('id')!, callerUsername(c), body as never, await workspaceContext(registry, c))
      if (!updated) return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
      return c.json(updated)
    } catch (err) {
      if (err instanceof RegistryError) {
        return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      }
      throw err
    }
  })

  // DELETE /personas/:id — any caller may delete; the caller username is audit-logged
  routes.delete('/:id', async (c) => {
    const ok = await registry.deletePersona(c.req.param('id')!, callerUsername(c), await workspaceContext(registry, c))
    if (!ok) return c.json({ code: 'NOT_FOUND', message: 'Persona not found.' }, 404)
    return c.json({ message: 'Persona deleted.' })
  })

  return routes
}
