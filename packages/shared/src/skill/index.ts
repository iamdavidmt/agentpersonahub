import type { Skill, SkillFile } from '../types/index.js'

export const SKILL_FILE_PREFIXES = ['references/', 'scripts/'] as const
export const MAX_SKILL_FILES = 32
export const MAX_SKILL_FILE_BYTES = 256 * 1024
export const MAX_SKILL_TOTAL_BYTES = 1024 * 1024

/** Shared wording for MCP tool descriptions and the web editor help text. */
export const SKILL_FILES_GUIDANCE =
  `Supporting files are { path, content } objects with relative paths under references/ or scripts/ (no "..", absolute paths or backslashes). At most ${MAX_SKILL_FILES} files, ${MAX_SKILL_FILE_BYTES / 1024} KB each, ${MAX_SKILL_TOTAL_BYTES / 1024} KB total.`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function utf8Bytes(value: string): number {
  const g = globalThis as unknown as { TextEncoder?: new () => { encode(input: string): Uint8Array }; Buffer?: { byteLength(s: string, enc: string): number } }
  if (g.TextEncoder) return new g.TextEncoder().encode(value).length
  if (g.Buffer) return g.Buffer.byteLength(value, 'utf8')
  // fallback: encodeURIComponent length approximation for ASCII-ish
  return unescape(encodeURIComponent(value)).length
}

export function normalizeSkillFilePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\.\/+/, '')
}

export function isAllowedSkillFilePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.endsWith('/')) return false
  if (path.includes('\0')) return false
  const parts = path.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return false
  if (!SKILL_FILE_PREFIXES.some((prefix) => path.startsWith(prefix))) return false
  // require a filename after prefix (and allow nested dirs)
  const rest = path.replace(/^(references|scripts)\//, '')
  return rest.length > 0 && !rest.includes('//')
}

export interface SkillFileValidationError {
  path?: string
  message: string
}

export function validateSkillFiles(input: unknown): SkillFileValidationError[] {
  if (input === undefined) return []
  if (!Array.isArray(input)) return [{ message: 'files must be an array.' }]
  const errors: SkillFileValidationError[] = []
  if (input.length > MAX_SKILL_FILES) errors.push({ message: `A skill may contain at most ${MAX_SKILL_FILES} supporting files.` })
  const seen = new Set<string>()
  let total = 0
  for (const raw of input) {
    if (!isRecord(raw)) {
      errors.push({ message: 'Each file must be an object with path and content.' })
      continue
    }
    const path = typeof raw['path'] === 'string' ? normalizeSkillFilePath(raw['path']) : ''
    const content = typeof raw['content']
    if (typeof raw['path'] !== 'string' || !path) {
      errors.push({ message: 'File path must be a non-empty string.' })
      continue
    }
    if (!isAllowedSkillFilePath(path)) {
      errors.push({ path, message: `Invalid file path "${path}". Allowed paths must be under references/ or scripts/ and contain no traversal segments.` })
      continue
    }
    if (seen.has(path)) {
      errors.push({ path, message: `Duplicate file path "${path}".` })
      continue
    }
    seen.add(path)
    if (typeof raw['content'] !== 'string') {
      errors.push({ path, message: `File "${path}" content must be a string.` })
      continue
    }
    const size = utf8Bytes(raw['content'])
    if (size > MAX_SKILL_FILE_BYTES) {
      errors.push({ path, message: `File "${path}" exceeds the ${MAX_SKILL_FILE_BYTES} byte limit.` })
    }
    total += size
  }
  if (total > MAX_SKILL_TOTAL_BYTES) errors.push({ message: `Total supporting file size exceeds the ${MAX_SKILL_TOTAL_BYTES} byte limit.` })
  return errors
}

export function canonicalSkillFiles(input: unknown): SkillFile[] | undefined {
  if (input === undefined) return undefined
  const errors = validateSkillFiles(input)
  if (errors.length > 0) {
    throw new Error(errors.map((e) => e.message).join(' '))
  }
  const files = (input as Array<{ path: string; content: string }>).map((f) => ({
    path: normalizeSkillFilePath(f.path),
    content: f.content,
  }))
  files.sort((a, b) => a.path.localeCompare(b.path))
  return files
}

export interface SkillExportSource {
  slug?: string
  username?: string
  name: string
  description: string
  instructions?: string
  tags?: string[]
  category?: string
  compatibilityNotes?: string
  licence?: string
  files?: SkillFile[]
  revision?: number
  createdAt?: string
  updatedAt?: string
}

export interface SkillManifest {
  format: 'agenthub-skill'
  formatVersion: 1
  name: string
  slug?: string
  description: string
  tags: string[]
  category?: string
  compatibilityNotes?: string
  licence?: string
  revision?: number
  author?: { username: string }
  createdAt?: string
  updatedAt?: string
  files: string[]
  exportedAt: string
}

export interface SkillBundle {
  files: Record<string, string>
  manifest: SkillManifest
  manifestJson: string
}

function renderSkillMarkdown(source: SkillExportSource): string {
  const frontmatter = [
    '---',
    `name: ${JSON.stringify(source.name)}`,
    `description: ${JSON.stringify(source.description)}`,
    ...(source.slug ? [`slug: ${JSON.stringify(source.slug)}`] : []),
    ...(source.username ? [`username: ${JSON.stringify(source.username)}`] : []),
    ...(source.category ? [`category: ${JSON.stringify(source.category)}`] : []),
    ...(source.licence ? [`licence: ${JSON.stringify(source.licence)}`] : []),
    ...(source.revision !== undefined ? [`revision: ${source.revision}`] : []),
    ...(source.tags?.length ? ['tags:', ...source.tags.map((t) => `  - ${JSON.stringify(t)}`)] : ['tags: []']),
    '---',
    '',
  ]
  const body = (source.instructions ?? '').replace(/\r\n/g, '\n').trim()
  return `${frontmatter.join('\n')}${body}\n`
}

export function exportSkillBundle(source: SkillExportSource): SkillBundle {
  const files: Record<string, string> = {}
  files['SKILL.md'] = renderSkillMarkdown(source)
  for (const file of source.files ?? []) {
    files[file.path] = file.content
  }
  const manifest: SkillManifest = {
    format: 'agenthub-skill',
    formatVersion: 1,
    name: source.name,
    ...(source.slug ? { slug: source.slug } : {}),
    description: source.description,
    tags: source.tags ? [...source.tags] : [],
    ...(source.category ? { category: source.category } : {}),
    ...(source.compatibilityNotes ? { compatibilityNotes: source.compatibilityNotes } : {}),
    ...(source.licence ? { licence: source.licence } : {}),
    ...(source.revision !== undefined ? { revision: source.revision } : {}),
    ...(source.username ? { author: { username: source.username } } : {}),
    ...(source.createdAt ? { createdAt: source.createdAt } : {}),
    ...(source.updatedAt ? { updatedAt: source.updatedAt } : {}),
    files: Object.keys(files).sort(),
    exportedAt: new Date().toISOString(),
  }
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`
  files['manifest.json'] = manifestJson
  manifest.files = Object.keys(files).sort()
  return { files, manifest, manifestJson: `${JSON.stringify(manifest, null, 2)}\n` }
}

export interface ImportedSkill {
  name: string
  description: string
  instructions?: string
  tags?: string[]
  category?: string
  compatibilityNotes?: string
  licence?: string
  files?: SkillFile[]
  slug?: string
}

export class SkillImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SkillImportError'
  }
}

function parseFrontmatter(markdown: string): { data: Record<string, unknown>; body: string } {
  const normalized = markdown.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { data: {}, body: normalized }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) return { data: {}, body: normalized }
  const raw = normalized.slice(4, end)
  const body = normalized.slice(end + 5)
  const data: Record<string, unknown> = {}
  let currentListKey: string | undefined
  for (const line of raw.split('\n')) {
    const list = line.match(/^\s*-\s+(.*)$/)
    if (list && currentListKey) {
      const arr = (data[currentListKey] as unknown[]) ?? []
      arr.push(JSON.parse(list[1]!))
      data[currentListKey] = arr
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) continue
    const [, key, value] = kv
    if (value === '') { data[key!] = []; currentListKey = key; continue }
    currentListKey = undefined
    try { data[key!] = JSON.parse(value!) } catch { data[key!] = value! }
  }
  return { data, body }
}

export function importSkillBundle(files: Record<string, string>): ImportedSkill {
  if (!isRecord(files)) throw new SkillImportError('files must be an object mapping paths to contents.')
  const normalizedEntries = Object.entries(files).map(([path, content]) => [normalizeSkillFilePath(path), content] as const)
  const map = new Map<string, string>()
  for (const [path, content] of normalizedEntries) {
    if (typeof content !== 'string') throw new SkillImportError(`File "${path}" content must be a string.`)
    if (map.has(path)) throw new SkillImportError(`Duplicate file path "${path}".`)
    map.set(path, content)
  }

  const manifestRaw = map.get('manifest.json')
  let manifest: Partial<SkillManifest> | undefined
  if (manifestRaw) {
    try {
      const parsed = JSON.parse(manifestRaw) as unknown
      if (!isRecord(parsed)) throw new Error('manifest must be an object')
      manifest = parsed as Partial<SkillManifest>
      if (manifest.format !== undefined && manifest.format !== 'agenthub-skill') {
        throw new SkillImportError(`Unsupported skill manifest format "${String(manifest.format)}".`)
      }
    } catch (err) {
      if (err instanceof SkillImportError) throw err
      throw new SkillImportError('manifest.json is not valid JSON.')
    }
  }

  const skillMd = map.get('SKILL.md') ?? map.get('skill.md')
  let mdData: Record<string, unknown> = {}
  let instructions: string | undefined
  if (skillMd !== undefined) {
    const parsed = parseFrontmatter(skillMd)
    mdData = parsed.data
    const body = parsed.body.trim()
    instructions = body ? parsed.body.replace(/^\n/, '') : undefined
  }

  const supporting: SkillFile[] = []
  for (const [path, content] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (path === 'manifest.json' || path.toLowerCase() === 'skill.md') continue
    if (!isAllowedSkillFilePath(path)) {
      throw new SkillImportError(`Unsupported skill file path "${path}". Only references/* and scripts/* are allowed.`)
    }
    supporting.push({ path, content })
  }

  const name = (typeof manifest?.name === 'string' && manifest.name) || (typeof mdData['name'] === 'string' && mdData['name']) || ''
  const description = (typeof manifest?.description === 'string' && manifest.description) || (typeof mdData['description'] === 'string' && mdData['description']) || ''
  if (!name.trim() || !description.trim()) {
    throw new SkillImportError('Skill bundle must include a name and description (in manifest.json or SKILL.md frontmatter).')
  }
  const tags = Array.isArray(manifest?.tags) ? manifest!.tags.filter((t): t is string => typeof t === 'string')
    : Array.isArray(mdData['tags']) ? (mdData['tags'] as unknown[]).filter((t): t is string => typeof t === 'string')
    : undefined

  const filesList = canonicalSkillFiles(supporting)
  return {
    name: name.trim(),
    description: description.trim(),
    ...(instructions !== undefined ? { instructions } : {}),
    ...(tags?.length ? { tags } : tags ? { tags: [] } : {}),
    ...(typeof manifest?.category === 'string' ? { category: manifest.category } : typeof mdData['category'] === 'string' ? { category: mdData['category'] as string } : {}),
    ...(typeof manifest?.compatibilityNotes === 'string' ? { compatibilityNotes: manifest.compatibilityNotes } : {}),
    ...(typeof manifest?.licence === 'string' ? { licence: manifest.licence } : typeof mdData['licence'] === 'string' ? { licence: mdData['licence'] as string } : {}),
    ...(filesList?.length ? { files: filesList } : {}),
    ...(typeof manifest?.slug === 'string' ? { slug: manifest.slug } : typeof mdData['slug'] === 'string' ? { slug: mdData['slug'] as string } : {}),
  }
}

export function skillToExportSource(skill: Skill): SkillExportSource {
  return {
    slug: skill.slug,
    username: skill.username,
    name: skill.name,
    description: skill.description,
    ...(skill.instructions !== undefined ? { instructions: skill.instructions } : {}),
    tags: [...skill.tags],
    ...(skill.category !== undefined ? { category: skill.category } : {}),
    ...(skill.compatibilityNotes !== undefined ? { compatibilityNotes: skill.compatibilityNotes } : {}),
    ...(skill.licence !== undefined ? { licence: skill.licence } : {}),
    ...(skill.files !== undefined ? { files: skill.files.map((f) => ({ ...f })) } : {}),
    ...(skill.revision !== undefined ? { revision: skill.revision } : {}),
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
  }
}
