import { createHash } from 'node:crypto'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import {
  exportSkillBundle,
  isAllowedSkillFilePath,
  normalizeSkillFilePath,
  type Skill,
} from '@agenthub/shared'

export const MCP_SKILLS_EXTENSION_ID = 'io.modelcontextprotocol/skills'

const DEFAULT_PAGE_SIZE = 50

export const SkillsListRequestSchema = z.object({
  method: z.literal('skills/list'),
  params: z
    .object({
      cursor: z.string().optional(),
    })
    .optional(),
})

export const SkillsGetRequestSchema = z.object({
  method: z.literal('skills/get'),
  params: z.object({
    uri: z.string().min(1),
  }),
})

export interface McpSkillResourceEntry {
  uri: string
  digest: string
  size: number
}

export interface McpSkillEntry {
  uri: string
  frontmatter: {
    name: string
    description: string
    license?: string
    compatibility?: string
    metadata: Record<string, string>
  }
  resources: McpSkillResourceEntry[]
}

export interface ParsedSkillUri {
  username?: string | undefined
  slug: string
  path: string
}

function sha256Digest(data: Buffer | string): string {
  const hex = typeof data === 'string'
    ? createHash('sha256').update(data, 'utf8').digest('hex')
    : createHash('sha256').update(data).digest('hex')
  return `sha256:${hex}`
}

/**
 * Parses `skill://<username>/<slug>/<path>` or `skill://<slug>/<path>` URIs.
 * Returns undefined for malformed URIs or traversal attempts.
 */
export function parseSkillUri(rawUri: string): ParsedSkillUri | undefined {
  let parsed: URL
  try {
    parsed = new URL(rawUri)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'skill:' || !parsed.hostname) return undefined

  const host = decodeURIComponent(parsed.hostname)
  const segments = parsed.pathname
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => decodeURIComponent(s))

  if (segments.length === 0) return undefined

  // `skill://<slug>/SKILL.md` (single-segment shorthand)
  if (segments.length === 1 && segments[0]!.toLowerCase() === 'skill.md') {
    return { slug: host, path: 'SKILL.md' }
  }

  // `skill://<username>/<slug>/<path...>`
  if (segments.length >= 2) {
    const [slug, ...rest] = segments
    if (!slug) return undefined
    return {
      username: host,
      slug,
      path: rest.join('/'),
    }
  }

  return undefined
}

/** Converts an internal Agent Persona Hub `Skill` into a SEP-2640 skill manifest entry. */
export function toMcpSkillEntry(skill: Skill): McpSkillEntry {
  const baseUri = `skill://${skill.username}/${skill.slug}`
  const entrypointUri = `${baseUri}/SKILL.md`
  const bundle = exportSkillBundle(skill, { includeManifest: false })
  const skillMd = bundle.files['SKILL.md'] ?? ''

  const resources: McpSkillResourceEntry[] = [
    {
      uri: entrypointUri,
      digest: sha256Digest(skillMd),
      size: Buffer.byteLength(skillMd, 'utf8'),
    },
  ]

  for (const file of skill.files ?? []) {
    const rawBuf = file.encoding === 'base64'
      ? Buffer.from(file.content, 'base64')
      : Buffer.from(file.content, 'utf8')
    const digest = file.hash
      ? (file.hash.startsWith('sha256:') ? file.hash : `sha256:${file.hash}`)
      : sha256Digest(rawBuf)
    resources.push({
      uri: `${baseUri}/${file.path}`,
      digest,
      size: file.size ?? rawBuf.byteLength,
    })
  }

  return {
    uri: entrypointUri,
    frontmatter: {
      name: skill.slug,
      description: skill.description,
      ...(skill.licence ? { license: skill.licence } : {}),
      ...(skill.compatibilityNotes ? { compatibility: skill.compatibilityNotes } : {}),
      metadata: {
        username: skill.username,
        displayName: skill.name,
        revision: String(skill.revision ?? 1),
        ...(skill.category ? { category: skill.category } : {}),
      },
    },
    resources,
  }
}

export interface SkillsExtensionDeps {
  listVisibleSkills: () => Promise<Skill[]>
  resolveSkill: (ref: { username?: string | undefined; slug: string }) => Promise<Skill | undefined>
}

/**
 * Registers the official MCP Skills extension (`io.modelcontextprotocol/skills`):
 * `skills/list`, `skills/get`, and `skill://` `resources/read` handlers.
 */
export function registerSkillsExtension(server: McpServer, deps: SkillsExtensionDeps): void {
  server.server.setRequestHandler(SkillsListRequestSchema, async (request) => {
    const cursor = request.params?.cursor
    let offset = 0
    if (cursor !== undefined) {
      const parsed = Number.parseInt(cursor, 10)
      if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== cursor) {
        throw new McpError(ErrorCode.InvalidParams, `Invalid pagination cursor: ${cursor}`)
      }
      offset = parsed
    }

    const all = await deps.listVisibleSkills()
    const slice = all.slice(offset, offset + DEFAULT_PAGE_SIZE)
    const nextOffset = offset + slice.length
    const nextCursor = nextOffset < all.length ? String(nextOffset) : undefined

    return {
      resultType: 'complete',
      skills: slice.map(toMcpSkillEntry),
      ...(nextCursor !== undefined ? { nextCursor } : {}),
    }
  })

  server.server.setRequestHandler(SkillsGetRequestSchema, async (request) => {
    const parsed = parseSkillUri(request.params.uri)
    if (!parsed || parsed.path.toLowerCase() !== 'skill.md') {
      throw new McpError(ErrorCode.InvalidParams, `Invalid skill URI: ${request.params.uri}`)
    }
    const skill = await deps.resolveSkill({ username: parsed.username, slug: parsed.slug })
    if (!skill) {
      throw new McpError(ErrorCode.InvalidParams, `Skill not found: ${request.params.uri}`)
    }
    return {
      resultType: 'complete',
      skill: toMcpSkillEntry(skill),
    }
  })

  server.registerResource(
    'mcp_skill_package_file',
    new ResourceTemplate('skill://{username}/{slug}/{+path}', { list: undefined }),
    {
      title: 'MCP Skill package resource',
      description: 'Read SKILL.md or supporting files via the MCP Skills extension skill:// URI scheme.',
    },
    async (uri, variables) => {
      const owner = String(variables['username'] ?? '')
      const slug = String(variables['slug'] ?? '')
      const rawPath = Array.isArray(variables['path'])
        ? variables['path'].join('/')
        : String(variables['path'] ?? '')

      const skill = await deps.resolveSkill({ username: owner, slug })
      if (!skill) {
        throw new McpError(ErrorCode.InvalidParams, `Skill not found: ${uri.href}`)
      }

      const normalized = normalizeSkillFilePath(rawPath)
      if (normalized.toLowerCase() === 'skill.md') {
        const bundle = exportSkillBundle(skill, { includeManifest: false })
        return {
          contents: [{
            uri: uri.href,
            mimeType: 'text/markdown; charset=utf-8',
            text: bundle.files['SKILL.md'] ?? '',
          }],
        }
      }

      if (!isAllowedSkillFilePath(rawPath)) {
        throw new McpError(ErrorCode.InvalidParams, `Invalid file path "${rawPath}".`)
      }
      const file = skill.files?.find((f) => f.path === normalized)
      if (!file) {
        throw new McpError(ErrorCode.InvalidParams, `File "${normalized}" not found in skill.`)
      }
      return {
        contents: [{
          uri: uri.href,
          mimeType: file.mimeType ?? 'text/plain; charset=utf-8',
          ...(file.encoding === 'base64' ? { blob: file.content } : { text: file.content }),
        }],
      }
    },
  )
}
