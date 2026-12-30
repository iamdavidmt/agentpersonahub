import { Hono } from 'hono'
import { parseRevisionRef, RegistryError, type Registry } from '../store/registry.js'
import { callerUsername, errorStatus, parseScopeKind, workspaceContext } from './scope.js'
import {
  bytesToBase64,
  decodeSkillFileBytes,
  exportSkillBundle,
  importSkillBundle,
  inferSkillFileMimeType,
  isAllowedSkillFilePath,
  isLikelyBinaryMimeType,
  normalizeSkillFilePath,
  toSkillFileMetadata,
  zipStore,
  type LicenceId,
  type SkillFile,
  type SkillFileEncoding,
} from '@agenthub/shared'
import { parseZipEntries } from '../utils/zip.js'
import { GitHubImportError, importSkillFromGitHub, type FetchLike } from '../utils/github.js'

function extractWildcardFilePath(fullPath: string, prefixMarker: string): string {
  const idx = fullPath.indexOf(prefixMarker)
  if (idx === -1) return ''
  const raw = fullPath.slice(idx + prefixMarker.length)
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function createSkillRoutes(
  registry: Registry,
  options?: { githubFetch?: FetchLike },
): Hono {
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

  // GET /skills/:id/files — list package file metadata (optional ?revision=<ref>)
  routes.get('/:id/files', async (c) => {
    const id = c.req.param('id')!
    const rawRef = c.req.query('revision') ?? 'latest'
    const revisionRef = parseRevisionRef(rawRef)
    if (!revisionRef) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid revision reference.' }, 400)
    }
    const skill = await registry.getSkillRevisionById(id, revisionRef, await workspaceContext(registry, c))
    if (!skill) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    return c.json({
      skillId: skill.id,
      revision: skill.revision ?? 1,
      files: (skill.files ?? []).map(toSkillFileMetadata),
    })
  })

  // GET /skills/:id/files/* — download or inspect a single package file
  routes.get('/:id/files/*', async (c) => {
    const id = c.req.param('id')!
    const filePath = extractWildcardFilePath(c.req.path, `/skills/${id}/files/`)
    if (!filePath || !isAllowedSkillFilePath(filePath)) {
      return c.json({ code: 'VALIDATION_ERROR', message: `Invalid file path "${filePath}".` }, 400)
    }
    const rawRef = c.req.query('revision') ?? 'latest'
    const revisionRef = parseRevisionRef(rawRef)
    if (!revisionRef) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid revision reference.' }, 400)
    }
    const file = await registry.getSkillFile(id, filePath, revisionRef, await workspaceContext(registry, c))
    if (!file) return c.json({ code: 'NOT_FOUND', message: 'Skill file not found.' }, 404)

    if (c.req.query('format') === 'json') {
      return c.json(file)
    }

    const bytes = decodeSkillFileBytes(file.content, file.encoding ?? 'utf8')
    const mimeType = file.mimeType ?? inferSkillFileMimeType(file.path, file.encoding ?? 'utf8')
    const headers: Record<string, string> = {
      'Content-Type': mimeType,
      'Content-Length': String(bytes.length),
      'X-Content-Type-Options': 'nosniff',
    }
    if (file.hash) headers['ETag'] = `"${file.hash}"`
    if (c.req.query('download') === '1' || c.req.query('download') === 'true') {
      const rawName = file.path.split('/').pop() ?? 'file'
      const safeName = rawName.replace(/["\r\n]/g, '_')
      headers['Content-Disposition'] = `attachment; filename="${safeName}"`
    }
    return new Response(Buffer.from(bytes), { status: 200, headers })
  })

  // PUT /skills/:id/files/* — create or update a single file in a skill package
  routes.put('/:id/files/*', async (c) => {
    const id = c.req.param('id')!
    const filePath = extractWildcardFilePath(c.req.path, `/skills/${id}/files/`)
    if (!filePath || !isAllowedSkillFilePath(filePath)) {
      return c.json({ code: 'VALIDATION_ERROR', message: `Invalid file path "${filePath}".` }, 400)
    }
    const normalizedPath = normalizeSkillFilePath(filePath)
    const contentType = (c.req.header('Content-Type') ?? '').toLowerCase()

    let fileInput: SkillFile
    if (contentType.includes('application/json')) {
      const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
      if (typeof body['content'] !== 'string') {
        return c.json({ code: 'VALIDATION_ERROR', message: 'content must be a string.' }, 400)
      }
      const encoding = (body['encoding'] as SkillFileEncoding | undefined) ?? 'utf8'
      fileInput = {
        path: normalizedPath,
        content: body['content'],
        encoding,
        ...(typeof body['mimeType'] === 'string' ? { mimeType: body['mimeType'] } : {}),
      }
    } else {
      const buf = new Uint8Array(await c.req.arrayBuffer())
      const inferred = inferSkillFileMimeType(normalizedPath)
      const binary = isLikelyBinaryMimeType(contentType || inferred)
      fileInput = {
        path: normalizedPath,
        content: binary ? bytesToBase64(buf) : new TextDecoder('utf-8').decode(buf),
        encoding: binary ? 'base64' : 'utf8',
        ...(contentType ? { mimeType: contentType.split(';')[0]!.trim() } : {}),
      }
    }

    try {
      const updated = await registry.upsertSkillFile(
        id,
        callerUsername(c),
        fileInput,
        await workspaceContext(registry, c),
      )
      if (!updated) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
      return c.json(updated)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      if (err instanceof Error) return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      throw err
    }
  })

  // POST /skills/import/github — snapshot import from a public GitHub repo or subdirectory
  routes.post('/import/github', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    try {
      const imported = await importSkillFromGitHub(
        {
          url: typeof body['url'] === 'string' ? body['url'] : undefined,
          repo: typeof body['repo'] === 'string' ? body['repo'] : undefined,
          ref: typeof body['ref'] === 'string' ? body['ref'] : undefined,
          path: typeof body['path'] === 'string' ? body['path'] : undefined,
        },
        { fetchFn: options?.githubFetch },
      )
      const skill = await registry.createSkill(
        callerUsername(c),
        {
          name: imported.name,
          description: imported.description,
          instructions: imported.instructions,
          tags: imported.tags,
          category: imported.category as never,
          compatibilityNotes: imported.compatibilityNotes,
          licence: imported.licence as never,
          files: imported.files,
          frontmatter: imported.frontmatter,
          provenance: imported.provenance,
          scope: body['scope'] as never,
          workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        },
        await workspaceContext(registry, c),
      )
      return c.json(skill, 201)
    } catch (err) {
      if (err instanceof GitHubImportError) {
        const code = err.status === 404 ? 'NOT_FOUND' : err.status === 429 ? 'RATE_LIMITED' : 'VALIDATION_ERROR'
        return c.json({ code, message: err.message }, err.status as never)
      }
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      if (err instanceof Error) return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      throw err
    }
  })

  // DELETE /skills/:id/files/* — delete a single file from a skill package
  routes.delete('/:id/files/*', async (c) => {
    const id = c.req.param('id')!
    const filePath = extractWildcardFilePath(c.req.path, `/skills/${id}/files/`)
    if (!filePath || !isAllowedSkillFilePath(filePath)) {
      return c.json({ code: 'VALIDATION_ERROR', message: `Invalid file path "${filePath}".` }, 400)
    }
    const result = await registry.deleteSkillFile(
      id,
      callerUsername(c),
      filePath,
      await workspaceContext(registry, c),
    )
    if (!result) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    if (!result.deleted) return c.json({ code: 'NOT_FOUND', message: 'Skill file not found.' }, 404)
    return c.json({ message: 'File deleted.', skill: result.skill })
  })

  // GET /skills/:id/export — portable skill bundle (JSON), ZIP, or Markdown
  routes.get('/:id/export', async (c) => {
    const rawRef = c.req.query('revision') ?? 'latest'
    const revisionRef = parseRevisionRef(rawRef)
    if (!revisionRef) {
      return c.json({ code: 'VALIDATION_ERROR', message: 'Invalid revision reference.' }, 400)
    }
    const skill = await registry.getSkillRevisionById(
      c.req.param('id')!,
      revisionRef,
      await workspaceContext(registry, c),
    )
    if (!skill) return c.json({ code: 'NOT_FOUND', message: 'Skill not found.' }, 404)
    const portable = c.req.query('portable') === '1' || c.req.query('portable') === 'true'
    const bundle = exportSkillBundle(skill, { includeManifest: !portable })
    const format = c.req.query('format') ?? 'json'
    if (format === 'zip') {
      return new Response(Buffer.from(zipStore(bundle.binaryFiles)), {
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

  // POST /skills/import — create a skill from a portable JSON bundle or ZIP archive
  routes.post('/import', async (c) => {
    const contentType = (c.req.header('Content-Type') ?? '').toLowerCase()
    try {
      let imported
      let scope = c.req.query('scope')
      let workspaceId = c.req.query('workspaceId')

      if (contentType.includes('application/zip') || contentType.includes('application/octet-stream')) {
        const zipBytes = new Uint8Array(await c.req.arrayBuffer())
        const entries = parseZipEntries(zipBytes)
        imported = importSkillBundle(entries)
        imported.provenance = imported.provenance ?? {
          source: 'zip',
          importedAt: new Date().toISOString(),
        }
      } else if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData()
        const fileEntry = form.get('file')
        if (!fileEntry || typeof fileEntry === 'string') {
          return c.json({ code: 'VALIDATION_ERROR', message: 'Multipart field "file" (ZIP) is required.' }, 400)
        }
        const zipBytes = new Uint8Array(await fileEntry.arrayBuffer())
        const entries = parseZipEntries(zipBytes)
        imported = importSkillBundle(entries)
        imported.provenance = imported.provenance ?? {
          source: 'zip',
          importedAt: new Date().toISOString(),
        }
        const formScope = form.get('scope')
        const formWs = form.get('workspaceId')
        if (typeof formScope === 'string') scope = formScope
        if (typeof formWs === 'string') workspaceId = formWs
      } else {
        const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
        const files = body['files']
        if (!files || typeof files !== 'object' || Array.isArray(files)) {
          return c.json({ code: 'VALIDATION_ERROR', message: 'files is required and must be an object mapping paths to contents.' }, 400)
        }
        imported = importSkillBundle(files as Record<string, string>)
        if (typeof body['scope'] === 'string') scope = body['scope']
        if (typeof body['workspaceId'] === 'string') workspaceId = body['workspaceId']
      }

      const skill = await registry.createSkill(callerUsername(c), {
        name: imported.name,
        description: imported.description,
        instructions: imported.instructions,
        tags: imported.tags,
        category: imported.category as never,
        compatibilityNotes: imported.compatibilityNotes,
        licence: imported.licence as never,
        files: imported.files,
        frontmatter: imported.frontmatter,
        provenance: imported.provenance,
        scope: scope as never,
        workspaceId,
      }, await workspaceContext(registry, c))
      return c.json(skill, 201)
    } catch (err) {
      if (err instanceof RegistryError) return c.json({ code: err.code, message: err.message }, errorStatus(err.code) as never)
      if (err instanceof Error) return c.json({ code: 'VALIDATION_ERROR', message: err.message }, 400)
      throw err
    }
  })

  // POST /skills/import/github — snapshot import from a public GitHub repo or subdirectory
  routes.post('/import/github', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    try {
      const imported = await importSkillFromGitHub(
        {
          url: typeof body['url'] === 'string' ? body['url'] : undefined,
          repo: typeof body['repo'] === 'string' ? body['repo'] : undefined,
          ref: typeof body['ref'] === 'string' ? body['ref'] : undefined,
          path: typeof body['path'] === 'string' ? body['path'] : undefined,
        },
        { fetchFn: options?.githubFetch },
      )
      const skill = await registry.createSkill(
        callerUsername(c),
        {
          name: imported.name,
          description: imported.description,
          instructions: imported.instructions,
          tags: imported.tags,
          category: imported.category as never,
          compatibilityNotes: imported.compatibilityNotes,
          licence: imported.licence as never,
          files: imported.files,
          frontmatter: imported.frontmatter,
          provenance: imported.provenance,
          scope: body['scope'] as never,
          workspaceId: typeof body['workspaceId'] === 'string' ? body['workspaceId'] : undefined,
        },
        await workspaceContext(registry, c),
      )
      return c.json(skill, 201)
    } catch (err) {
      if (err instanceof GitHubImportError) {
        const code = err.status === 404 ? 'NOT_FOUND' : err.status === 429 ? 'RATE_LIMITED' : 'VALIDATION_ERROR'
        return c.json({ code, message: err.message }, err.status as never)
      }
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
        frontmatter:
          body['frontmatter'] && typeof body['frontmatter'] === 'object' && !Array.isArray(body['frontmatter'])
            ? (body['frontmatter'] as Record<string, unknown>)
            : undefined,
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
