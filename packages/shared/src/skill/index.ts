import type {
  Skill,
  SkillFile,
  SkillFileEncoding,
  SkillFileMetadata,
  SkillProvenance,
} from '../types/index.js'
import { crc32 } from '../persona/zip.js'

export const SKILL_FILE_PREFIXES = ['references/', 'scripts/', 'assets/'] as const
export const MAX_SKILL_FILES = 64
export const MAX_SKILL_FILE_BYTES = 512 * 1024
export const MAX_SKILL_TOTAL_BYTES = 4 * 1024 * 1024

export interface SkillPackageLimits {
  maxFiles: number
  maxFileBytes: number
  maxTotalBytes: number
}

export const DEFAULT_SKILL_PACKAGE_LIMITS: SkillPackageLimits = {
  maxFiles: MAX_SKILL_FILES,
  maxFileBytes: MAX_SKILL_FILE_BYTES,
  maxTotalBytes: MAX_SKILL_TOTAL_BYTES,
}

/** Shared wording for MCP tool descriptions and the web editor help text. */
export const SKILL_FILES_GUIDANCE =
  `Package files are { path, content, encoding? } objects with safe relative paths (no "..", absolute paths or backslashes). Supports text (utf8) and binary (base64) files. At most ${MAX_SKILL_FILES} files, ${MAX_SKILL_FILE_BYTES / 1024} KB each, ${MAX_SKILL_TOTAL_BYTES / (1024 * 1024)} MB total.`

const RESERVED_ROOT_FILES = new Set(['skill.md', 'manifest.json'])

const MIME_BY_EXT: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'application/yaml; charset=utf-8',
  '.yml': 'application/yaml; charset=utf-8',
  '.toml': 'application/toml; charset=utf-8',
  '.sh': 'text/x-shellscript; charset=utf-8',
  '.bash': 'text/x-shellscript; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/typescript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function resolveSkillPackageLimits(limits?: Partial<SkillPackageLimits>): SkillPackageLimits {
  return {
    maxFiles: limits?.maxFiles ?? DEFAULT_SKILL_PACKAGE_LIMITS.maxFiles,
    maxFileBytes: limits?.maxFileBytes ?? DEFAULT_SKILL_PACKAGE_LIMITS.maxFileBytes,
    maxTotalBytes: limits?.maxTotalBytes ?? DEFAULT_SKILL_PACKAGE_LIMITS.maxTotalBytes,
  }
}

export function utf8ToBytes(value: string): Uint8Array {
  const g = globalThis as unknown as {
    TextEncoder?: new () => { encode(input: string): Uint8Array }
    Buffer?: { from(s: string, enc: string): Uint8Array }
  }
  if (g.TextEncoder) return new g.TextEncoder().encode(value)
  if (g.Buffer) return g.Buffer.from(value, 'utf8')
  const encoded = encodeURIComponent(value).replace(/%([0-9A-F]{2})/g, (_, p1) =>
    String.fromCharCode(parseInt(p1, 16)),
  )
  const out = new Uint8Array(encoded.length)
  for (let i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i)
  return out
}

export function bytesToUtf8(bytes: Uint8Array): string {
  const g = globalThis as unknown as {
    TextDecoder?: new () => { decode(input: Uint8Array): string }
    Buffer?: { from(b: Uint8Array): { toString(enc: string): string } }
  }
  if (g.TextDecoder) return new g.TextDecoder().decode(bytes)
  if (g.Buffer) return g.Buffer.from(bytes).toString('utf8')
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return decodeURIComponent(escape(binary))
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '')
  const g = globalThis as unknown as {
    Buffer?: { from(s: string, enc: string): Uint8Array }
    atob?: (s: string) => string
  }
  if (g.Buffer) return new Uint8Array(g.Buffer.from(clean, 'base64'))
  if (g.atob) {
    const bin = g.atob(clean)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  throw new Error('Base64 decoding is not supported in this runtime.')
}

export function bytesToBase64(bytes: Uint8Array): string {
  const g = globalThis as unknown as {
    Buffer?: { from(b: Uint8Array): { toString(enc: string): string } }
    btoa?: (s: string) => string
  }
  if (g.Buffer) return g.Buffer.from(bytes).toString('base64')
  if (g.btoa) {
    let bin = ''
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
    return g.btoa(bin)
  }
  throw new Error('Base64 encoding is not supported in this runtime.')
}

export function isValidBase64(value: string): boolean {
  const clean = value.replace(/\s+/g, '')
  if (clean.length % 4 !== 0) return false
  return /^[A-Za-z0-9+/]*={0,2}$/.test(clean)
}

export function decodeSkillFileBytes(content: string, encoding: SkillFileEncoding = 'utf8'): Uint8Array {
  return encoding === 'base64' ? base64ToBytes(content) : utf8ToBytes(content)
}

export function encodeSkillFileBytes(bytes: Uint8Array, encoding: SkillFileEncoding = 'utf8'): string {
  return encoding === 'base64' ? bytesToBase64(bytes) : bytesToUtf8(bytes)
}

export function inferSkillFileMimeType(path: string, encoding: SkillFileEncoding = 'utf8'): string {
  const dot = path.lastIndexOf('.')
  if (dot !== -1) {
    const ext = path.slice(dot).toLowerCase()
    const known = MIME_BY_EXT[ext]
    if (known) return known
  }
  return encoding === 'base64' ? 'application/octet-stream' : 'text/plain; charset=utf-8'
}

export function isLikelyBinaryMimeType(mimeType: string): boolean {
  const lower = mimeType.toLowerCase()
  if (lower.startsWith('text/')) return false
  if (lower.includes('json') || lower.includes('yaml') || lower.includes('xml') || lower.includes('svg')) {
    return false
  }
  if (lower.includes('javascript') || lower.includes('typescript') || lower.includes('shellscript') || lower.includes('python') || lower.includes('toml')) {
    return false
  }
  return true
}

export function computeSkillFileHash(bytes: Uint8Array): string {
  const sum = crc32(bytes).toString(16).padStart(8, '0')
  return `crc32:${sum}`
}

export function normalizeSkillFilePath(path: string): string {
  return path.trim().replace(/^\.\/+/, '')
}

export function isAllowedSkillFilePath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') return false
  if (rawPath.includes('\\') || rawPath.includes('\0')) return false
  const path = normalizeSkillFilePath(rawPath)
  if (!path || path.startsWith('/') || path.endsWith('/')) return false
  if (/^[A-Za-z]:/.test(path)) return false
  if (path.includes('//')) return false
  const parts = path.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return false
  if (RESERVED_ROOT_FILES.has(path.toLowerCase())) return false
  return true
}

export interface SkillFileValidationError {
  path?: string
  message: string
}

export function validateSkillFiles(
  input: unknown,
  limits?: Partial<SkillPackageLimits>,
): SkillFileValidationError[] {
  if (input === undefined) return []
  if (!Array.isArray(input)) return [{ message: 'files must be an array.' }]
  const resolved = resolveSkillPackageLimits(limits)
  const errors: SkillFileValidationError[] = []
  if (input.length > resolved.maxFiles) {
    errors.push({ message: `A skill may contain at most ${resolved.maxFiles} package files.` })
  }
  const seen = new Set<string>()
  let total = 0
  for (const raw of input) {
    if (!isRecord(raw)) {
      errors.push({ message: 'Each file must be an object with path and content.' })
      continue
    }
    const rawPath = raw['path']
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      errors.push({ message: 'File path must be a non-empty string.' })
      continue
    }
    if (!isAllowedSkillFilePath(rawPath)) {
      errors.push({
        path: rawPath,
        message: `Invalid file path "${rawPath}". Paths must be relative, contain no "..", backslashes, or absolute prefixes, and must not overwrite SKILL.md or manifest.json.`,
      })
      continue
    }
    const path = normalizeSkillFilePath(rawPath)
    if (seen.has(path)) {
      errors.push({ path, message: `Duplicate file path "${path}".` })
      continue
    }
    seen.add(path)

    const encoding = raw['encoding'] ?? 'utf8'
    if (encoding !== 'utf8' && encoding !== 'base64') {
      errors.push({ path, message: `File "${path}" has unsupported encoding "${String(encoding)}". Use "utf8" or "base64".` })
      continue
    }

    if (typeof raw['content'] !== 'string') {
      errors.push({ path, message: `File "${path}" content must be a string.` })
      continue
    }

    if (encoding === 'base64' && !isValidBase64(raw['content'])) {
      errors.push({ path, message: `File "${path}" has invalid base64 content.` })
      continue
    }

    const size = decodeSkillFileBytes(raw['content'], encoding).length
    if (size > resolved.maxFileBytes) {
      errors.push({ path, message: `File "${path}" exceeds the ${resolved.maxFileBytes} byte limit.` })
    }
    total += size
  }
  if (total > resolved.maxTotalBytes) {
    errors.push({ message: `Total package file size exceeds the ${resolved.maxTotalBytes} byte limit.` })
  }
  return errors
}

export function enrichSkillFile(file: SkillFile): SkillFile {
  const path = normalizeSkillFilePath(file.path)
  const encoding: SkillFileEncoding = file.encoding ?? 'utf8'
  const bytes = decodeSkillFileBytes(file.content, encoding)
  const mimeType = file.mimeType ?? inferSkillFileMimeType(path, encoding)
  const size = bytes.length
  const hash = file.hash ?? computeSkillFileHash(bytes)
  return {
    path,
    content: file.content,
    encoding,
    mimeType,
    size,
    hash,
    ...(file.storageRef !== undefined ? { storageRef: file.storageRef } : {}),
  }
}

export function toSkillFileMetadata(file: SkillFile): SkillFileMetadata {
  const enriched = enrichSkillFile(file)
  return {
    path: enriched.path,
    encoding: enriched.encoding ?? 'utf8',
    mimeType: enriched.mimeType ?? 'text/plain; charset=utf-8',
    size: enriched.size ?? 0,
    hash: enriched.hash ?? '',
    ...(enriched.storageRef !== undefined ? { storageRef: enriched.storageRef } : {}),
  }
}

export function canonicalSkillFiles(
  input: unknown,
  limits?: Partial<SkillPackageLimits>,
): SkillFile[] | undefined {
  if (input === undefined) return undefined
  const errors = validateSkillFiles(input, limits)
  if (errors.length > 0) {
    throw new Error(errors.map((e) => e.message).join(' '))
  }
  const files = (input as SkillFile[]).map((f) => enrichSkillFile(f))
  files.sort((a, b) => a.path.localeCompare(b.path))
  return files
}

export function validateSkillFrontmatter(data: Record<string, unknown>): SkillFileValidationError[] {
  const errors: SkillFileValidationError[] = []
  if (typeof data['name'] !== 'string' || !data['name'].trim()) {
    errors.push({ path: 'SKILL.md', message: 'SKILL.md frontmatter requires a non-empty "name" string.' })
  }
  if (typeof data['description'] !== 'string' || !data['description'].trim()) {
    errors.push({ path: 'SKILL.md', message: 'SKILL.md frontmatter requires a non-empty "description" string.' })
  }
  if (data['tags'] !== undefined) {
    if (!Array.isArray(data['tags']) || data['tags'].some((t) => typeof t !== 'string')) {
      errors.push({ path: 'SKILL.md', message: 'SKILL.md frontmatter "tags" must be an array of strings.' })
    }
  }
  return errors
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
  frontmatter?: Record<string, unknown>
  provenance?: SkillProvenance
  revision?: number
  createdAt?: string
  updatedAt?: string
}

export interface SkillManifest {
  format: 'agenthub-skill'
  formatVersion: 1 | 2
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
  fileEntries?: SkillFileMetadata[]
  provenance?: SkillProvenance
  exportedAt: string
}

export interface SkillBundle {
  files: Record<string, string>
  /** Raw byte map for ZIP/binary-safe export (contains all text as UTF-8 and binary files decoded). */
  binaryFiles: Record<string, Uint8Array>
  manifest: SkillManifest
  manifestJson: string
}

const KNOWN_FRONTMATTER_KEYS = new Set([
  'name',
  'description',
  'slug',
  'username',
  'category',
  'licence',
  'license',
  'revision',
  'tags',
  'compatibility',
])

function formatYamlScalar(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value)
  }
  return JSON.stringify(value)
}

function renderExtraFrontmatterLines(extra: Record<string, unknown>): string[] {
  const lines: string[] = []
  for (const [key, val] of Object.entries(extra)) {
    if (KNOWN_FRONTMATTER_KEYS.has(key) || val === undefined) continue
    if (Array.isArray(val)) {
      if (val.length === 0) {
        lines.push(`${key}: []`)
      } else {
        lines.push(`${key}:`)
        for (const item of val) lines.push(`  - ${formatYamlScalar(item)}`)
      }
    } else if (isRecord(val)) {
      lines.push(`${key}:`)
      for (const [subKey, subVal] of Object.entries(val)) {
        lines.push(`  ${subKey}: ${formatYamlScalar(subVal)}`)
      }
    } else {
      lines.push(`${key}: ${formatYamlScalar(val)}`)
    }
  }
  return lines
}

function renderSkillMarkdown(source: SkillExportSource): string {
  const fm = source.frontmatter ?? {}
  const licenseValue = source.licence ?? (typeof fm['license'] === 'string' ? fm['license'] : undefined)
  const compatibilityValue =
    source.compatibilityNotes ?? (typeof fm['compatibility'] === 'string' ? fm['compatibility'] : undefined)

  const frontmatter = [
    '---',
    `name: ${JSON.stringify(source.name)}`,
    `description: ${JSON.stringify(source.description)}`,
    ...(source.slug ? [`slug: ${JSON.stringify(source.slug)}`] : []),
    ...(source.username ? [`username: ${JSON.stringify(source.username)}`] : []),
    ...(source.category ? [`category: ${JSON.stringify(source.category)}`] : []),
    ...(licenseValue ? [`licence: ${JSON.stringify(licenseValue)}`] : []),
    ...(compatibilityValue ? [`compatibility: ${JSON.stringify(compatibilityValue)}`] : []),
    ...(source.revision !== undefined ? [`revision: ${source.revision}`] : []),
    ...(source.tags?.length ? ['tags:', ...source.tags.map((t) => `  - ${JSON.stringify(t)}`)] : ['tags: []']),
    ...renderExtraFrontmatterLines(fm),
    '---',
    '',
  ]
  const body = (source.instructions ?? '').replace(/\r\n/g, '\n').trim()
  return `${frontmatter.join('\n')}${body}\n`
}

export function exportSkillBundle(
  source: SkillExportSource,
  options?: { includeManifest?: boolean },
): SkillBundle {
  const includeManifest = options?.includeManifest ?? true
  const files: Record<string, string> = {}
  const binaryFiles: Record<string, Uint8Array> = {}

  const skillMd = renderSkillMarkdown(source)
  files['SKILL.md'] = skillMd
  binaryFiles['SKILL.md'] = utf8ToBytes(skillMd)

  const fileEntries: SkillFileMetadata[] = []
  for (const rawFile of source.files ?? []) {
    const enriched = enrichSkillFile(rawFile)
    const encoding = enriched.encoding ?? 'utf8'
    files[enriched.path] = enriched.content
    binaryFiles[enriched.path] = decodeSkillFileBytes(enriched.content, encoding)
    fileEntries.push(toSkillFileMetadata(enriched))
  }

  const hasBinary = fileEntries.some((f) => f.encoding === 'base64')
  const manifest: SkillManifest = {
    format: 'agenthub-skill',
    formatVersion: hasBinary ? 2 : 1,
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
    ...(fileEntries.length ? { fileEntries } : {}),
    ...(source.provenance ? { provenance: source.provenance } : {}),
    exportedAt: new Date().toISOString(),
  }

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`
  if (includeManifest) {
    files['manifest.json'] = manifestJson
    binaryFiles['manifest.json'] = utf8ToBytes(manifestJson)
    manifest.files = Object.keys(files).sort()
  }
  return {
    files,
    binaryFiles,
    manifest,
    manifestJson: `${JSON.stringify(manifest, null, 2)}\n`,
  }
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
  frontmatter?: Record<string, unknown>
  provenance?: SkillProvenance
  slug?: string
}

export class SkillImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SkillImportError'
  }
}

function parseYamlScalar(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (trimmed === 'null') return null
  if (trimmed === '[]') return []
  try {
    return JSON.parse(trimmed)
  } catch {
    return trimmed
  }
}

export function parseSkillFrontmatter(markdown: string): { data: Record<string, unknown>; body: string } {
  const normalized = markdown.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { data: {}, body: normalized }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) return { data: {}, body: normalized }
  const raw = normalized.slice(4, end)
  const body = normalized.slice(end + 5)
  const data: Record<string, unknown> = {}
  let currentBlockKey: string | undefined

  for (const line of raw.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const list = line.match(/^\s+-\s+(.*)$/) ?? line.match(/^-\s+(.*)$/)
    if (list && currentBlockKey) {
      const existing = data[currentBlockKey]
      const arr = Array.isArray(existing) ? existing : []
      arr.push(parseYamlScalar(list[1]!))
      data[currentBlockKey] = arr
      continue
    }
    const nestedKv = line.match(/^\s{2,}([A-Za-z0-9_-]+):\s*(.*)$/)
    if (nestedKv && currentBlockKey) {
      const [, subKey, subVal] = nestedKv
      const existing = data[currentBlockKey]
      const obj = isRecord(existing) ? existing : {}
      obj[subKey!] = parseYamlScalar(subVal!)
      data[currentBlockKey] = obj
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) continue
    const [, key, value] = kv
    if (value === '') {
      currentBlockKey = key
      data[key!] = []
      continue
    }
    currentBlockKey = undefined
    data[key!] = parseYamlScalar(value!)
  }
  return { data, body }
}

function isUtf8TextBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) return false
  }
  try {
    const g = globalThis as unknown as {
      TextDecoder?: new (label?: string, opts?: { fatal?: boolean }) => { decode(input: Uint8Array): string }
    }
    if (g.TextDecoder) {
      new g.TextDecoder('utf-8', { fatal: true }).decode(bytes)
    }
    return true
  } catch {
    return false
  }
}

export function importSkillBundle(
  files: Record<string, string | Uint8Array>,
  limits?: Partial<SkillPackageLimits>,
): ImportedSkill {
  if (!isRecord(files)) throw new SkillImportError('files must be an object mapping paths to contents.')

  const map = new Map<string, string | Uint8Array>()
  for (const [rawPath, content] of Object.entries(files)) {
    if (typeof content !== 'string' && !(content instanceof Uint8Array)) {
      throw new SkillImportError(`File "${rawPath}" content must be a string or binary buffer.`)
    }
    if (rawPath.includes('\\') || rawPath.includes('\0')) {
      throw new SkillImportError(`Invalid file path "${rawPath}".`)
    }
    const path = normalizeSkillFilePath(rawPath)
    if (!path || path.startsWith('/') || path.endsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('//')) {
      throw new SkillImportError(`Invalid file path "${rawPath}".`)
    }
    const parts = path.split('/')
    if (parts.some((p) => p === '' || p === '.' || p === '..')) {
      throw new SkillImportError(`Invalid file path "${rawPath}".`)
    }
    if (map.has(path)) throw new SkillImportError(`Duplicate file path "${path}".`)
    map.set(path, content)
  }

  const readTextEntry = (path: string): string | undefined => {
    const entry = map.get(path)
    if (entry === undefined) return undefined
    return typeof entry === 'string' ? entry : bytesToUtf8(entry)
  }

  const manifestRaw = readTextEntry('manifest.json')
  let manifest: Partial<SkillManifest> | undefined
  const encodingByPath = new Map<string, SkillFileEncoding>()
  if (manifestRaw !== undefined) {
    try {
      const parsed = JSON.parse(manifestRaw) as unknown
      if (!isRecord(parsed)) throw new Error('manifest must be an object')
      manifest = parsed as Partial<SkillManifest>
      if (manifest.format !== undefined && manifest.format !== 'agenthub-skill') {
        throw new SkillImportError(`Unsupported skill manifest format "${String(manifest.format)}".`)
      }
      if (Array.isArray(manifest.fileEntries)) {
        for (const entry of manifest.fileEntries) {
          if (isRecord(entry) && typeof entry['path'] === 'string' && (entry['encoding'] === 'utf8' || entry['encoding'] === 'base64')) {
            encodingByPath.set(normalizeSkillFilePath(entry['path']), entry['encoding'])
          }
        }
      }
    } catch (err) {
      if (err instanceof SkillImportError) throw err
      throw new SkillImportError('manifest.json is not valid JSON.')
    }
  }

  const skillMd = readTextEntry('SKILL.md') ?? readTextEntry('skill.md')
  let mdData: Record<string, unknown> = {}
  let instructions: string | undefined
  if (skillMd !== undefined) {
    const parsed = parseSkillFrontmatter(skillMd)
    mdData = parsed.data
    const body = parsed.body.trim()
    instructions = body ? parsed.body.replace(/^\n/, '') : undefined
  }

  const supporting: SkillFile[] = []
  for (const [path, content] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (path === 'manifest.json' || path.toLowerCase() === 'skill.md') continue
    if (!isAllowedSkillFilePath(path)) {
      throw new SkillImportError(`Invalid file path "${path}".`)
    }
    if (typeof content === 'string') {
      const encoding = encodingByPath.get(path) ?? 'utf8'
      supporting.push({ path, content, encoding })
    } else {
      const declared = encodingByPath.get(path)
      const mime = inferSkillFileMimeType(path)
      const useText = declared === 'utf8' || (declared === undefined && !isLikelyBinaryMimeType(mime) && isUtf8TextBytes(content))
      if (useText) {
        supporting.push({ path, content: bytesToUtf8(content), encoding: 'utf8' })
      } else {
        supporting.push({ path, content: bytesToBase64(content), encoding: 'base64' })
      }
    }
  }

  const name =
    (typeof manifest?.name === 'string' && manifest.name) ||
    (typeof mdData['name'] === 'string' && mdData['name']) ||
    ''
  const description =
    (typeof manifest?.description === 'string' && manifest.description) ||
    (typeof mdData['description'] === 'string' && mdData['description']) ||
    ''
  if (!name.trim() || !description.trim()) {
    throw new SkillImportError('Skill bundle must include a name and description (in manifest.json or SKILL.md frontmatter).')
  }

  const tags = Array.isArray(manifest?.tags)
    ? manifest!.tags.filter((t): t is string => typeof t === 'string')
    : Array.isArray(mdData['tags'])
      ? (mdData['tags'] as unknown[]).filter((t): t is string => typeof t === 'string')
      : undefined

  const extraFrontmatter: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(mdData)) {
    if (!KNOWN_FRONTMATTER_KEYS.has(k)) {
      extraFrontmatter[k] = v
    }
  }

  let filesList: SkillFile[] | undefined
  try {
    filesList = canonicalSkillFiles(supporting, limits)
  } catch (err) {
    throw new SkillImportError(err instanceof Error ? err.message : 'Invalid package files.')
  }

  const licence =
    typeof manifest?.licence === 'string'
      ? manifest.licence
      : typeof mdData['licence'] === 'string'
        ? (mdData['licence'] as string)
        : typeof mdData['license'] === 'string'
          ? (mdData['license'] as string)
          : undefined

  const compatibilityNotes =
    typeof manifest?.compatibilityNotes === 'string'
      ? manifest.compatibilityNotes
      : typeof mdData['compatibility'] === 'string'
        ? (mdData['compatibility'] as string)
        : undefined

  return {
    name: name.trim(),
    description: description.trim(),
    ...(instructions !== undefined ? { instructions } : {}),
    ...(tags?.length ? { tags } : tags ? { tags: [] } : {}),
    ...(typeof manifest?.category === 'string'
      ? { category: manifest.category }
      : typeof mdData['category'] === 'string'
        ? { category: mdData['category'] as string }
        : {}),
    ...(compatibilityNotes !== undefined ? { compatibilityNotes } : {}),
    ...(licence !== undefined ? { licence } : {}),
    ...(filesList?.length ? { files: filesList } : {}),
    ...(Object.keys(extraFrontmatter).length ? { frontmatter: extraFrontmatter } : {}),
    ...(manifest?.provenance ? { provenance: manifest.provenance } : {}),
    ...(typeof manifest?.slug === 'string'
      ? { slug: manifest.slug }
      : typeof mdData['slug'] === 'string'
        ? { slug: mdData['slug'] as string }
        : {}),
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
    ...(skill.frontmatter !== undefined ? { frontmatter: { ...skill.frontmatter } } : {}),
    ...(skill.provenance !== undefined ? { provenance: { ...skill.provenance } } : {}),
    ...(skill.revision !== undefined ? { revision: skill.revision } : {}),
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
  }
}
