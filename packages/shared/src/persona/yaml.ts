import { LICENCES } from '../constants/index.js'
import { PersonaImportError } from './errors.js'

// ─── Minimal YAML (emitter + subset parser) ──────────────────────────────────
// Sufficient for the manifest shape this platform generates: nested maps,
// block sequences, scalars. Strings that look like numbers/booleans or carry
// special characters are double-quoted (JSON-compatible), which is valid YAML.

function needsQuote(s: string): boolean {
  return s === ''
    || /^\s|\s$/.test(s)
    || /[\n\r\t]/.test(s)
    || /:\s|:$/.test(s)
    || /\s#/.test(s)
    || /^[-?:,[\]{}#&*!|>'"%@`]/.test(s)
    || /[\[\]{}]/.test(s)
    || /^(true|false|null|yes|no|on|off|~)$/i.test(s)
    || /^-?\d+(\.\d+)+$/.test(s)
}

export function yamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  const s = String(value)
  return needsQuote(s) ? JSON.stringify(s) : s
}

function emitBlock(value: unknown, indent: number): string[] {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}[]`]
    const lines: string[] = []
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        const sub = emitBlock(item, indent + 2)
        // First line rides on the "- " marker
        lines.push(`${pad}- ${sub[0]!.slice(indent + 2)}`, ...sub.slice(1))
      } else {
        lines.push(`${pad}- ${yamlScalar(item)}`)
      }
    }
    return lines
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
    if (entries.length === 0) return [`${pad}{}`]
    const lines: string[] = []
    for (const [key, v] of entries) {
      if (Array.isArray(v) && v.length === 0) {
        lines.push(`${pad}${key}: []`)
      } else if (v !== null && typeof v === 'object') {
        lines.push(`${pad}${key}:`)
        lines.push(...emitBlock(v, indent + 2))
      } else {
        lines.push(`${pad}${key}: ${yamlScalar(v)}`)
      }
    }
    return lines
  }
  return [`${pad}${yamlScalar(value)}`]
}

export function toYaml(value: unknown): string {
  return `${emitBlock(value, 0).join('\n')}\n`
}

// ─── Parser (subset: maps, block sequences, scalars) ─────────────────────────

interface YamlLine { indent: number; content: string }

function parseScalarToken(token: string): unknown {
  const t = token.trim()
  if (t === '[]') return []
  if (t === '{}') return {}
  if (t.startsWith('"')) {
    try { return JSON.parse(t) as string } catch { return t.slice(1, -1) }
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) {
    return t.slice(1, -1).replace(/''/g, "'")
  }
  if (t === 'null' || t === '~') return null
  if (t === 'true') return true
  if (t === 'false') return false
  if (/^-?\d+$/.test(t)) return Number.parseInt(t, 10)
  if (/^-?\d+\.\d+$/.test(t)) return Number(t)
  return t
}

function isMapLine(content: string): boolean {
  return /^[^:\s][^:]*:(\s|$)/.test(content)
}

function parseNode(lines: YamlLine[], start: number, indent: number): [unknown, number] {
  const first = lines[start]
  if (!first) return [null, start]

  // Sequence
  if (first.content.startsWith('- ') || first.content === '-') {
    const items: unknown[] = []
    let i = start
    while (i < lines.length && lines[i]!.indent === indent && (lines[i]!.content.startsWith('- ') || lines[i]!.content === '-')) {
      const inline = lines[i]!.content === '-' ? '' : lines[i]!.content.slice(2)
      if (inline === '') {
        const [value, next] = parseNode(lines, i + 1, lines[i + 1]?.indent ?? indent + 2)
        items.push(value)
        i = next
      } else if (isMapLine(inline)) {
        // Inline first key of a map item; following keys sit at indent+2.
        const item: Record<string, unknown> = {}
        let j = i
        let firstLine = true
        while (j < lines.length) {
          const line = lines[j]!
          const content = firstLine ? inline : line.content
          const expectedIndent = firstLine ? indent : indent + 2
          if (!firstLine && line.indent !== expectedIndent) break
          if (!isMapLine(content)) break
          const colon = content.indexOf(':')
          const key = content.slice(0, colon).trim()
          const rest = content.slice(colon + 1).trim()
          if (rest !== '') {
            item[key] = parseScalarToken(rest)
            j++
          } else {
            const [value, next] = parseNode(lines, j + 1, lines[j + 1]?.indent ?? expectedIndent + 2)
            item[key] = value
            j = next
          }
          firstLine = false
        }
        items.push(item)
        i = j
      } else {
        items.push(parseScalarToken(inline))
        i++
      }
    }
    return [items, i]
  }

  // Mapping
  if (isMapLine(first.content)) {
    const obj: Record<string, unknown> = {}
    let i = start
    while (i < lines.length && lines[i]!.indent === indent && isMapLine(lines[i]!.content)) {
      const content = lines[i]!.content
      const colon = content.indexOf(':')
      const key = content.slice(0, colon).trim()
      const rest = content.slice(colon + 1).trim()
      if (rest !== '') {
        obj[key] = parseScalarToken(rest)
        i++
      } else if (i + 1 < lines.length && lines[i + 1]!.indent > indent) {
        const [value, next] = parseNode(lines, i + 1, lines[i + 1]!.indent)
        obj[key] = value
        i = next
      } else {
        obj[key] = null
        i++
      }
    }
    return [obj, i]
  }

  return [parseScalarToken(first.content), start + 1]
}

export function parseYaml(text: string): unknown {
  const lines: YamlLine[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    lines.push({ indent, content: raw.trim() })
  }
  if (lines.length === 0) return null
  const [value] = parseNode(lines, 0, lines[0]!.indent)
  return value
}

// ─── Canonical persona manifest (schema_version 1.0) ─────────────────────────

export interface PersonaManifestYaml {
  schema_version: '1.0'
  id: string
  name: string
  revision?: number
  description?: string
  author?: string
  license?: string
  persona: {
    entrypoint: 'persona.md'
    files: string[]
  }
  metadata: {
    category?: string
    tags: string[]
    skills?: Array<{ slug: string; username?: string }>
    // Legacy tier keys, accepted on import and merged into `skills`.
    required_skills?: Array<{ slug: string; username?: string }>
    recommended_skills?: Array<{ slug: string; username?: string }>
    optional_skills?: Array<{ slug: string; username?: string }>
    created_at?: string
    updated_at?: string
  }
  adapters: {
    opencode?: { entrypoint: string }
    kilo?: { entrypoint: string }
    openclaw?: { files: string[] }
  }
}

export function renderManifestYaml(manifest: PersonaManifestYaml): string {
  return toYaml(manifest)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function validatePersonaManifest(input: unknown): string[] {
  if (!isRecord(input)) return ['Manifest must be an object.']
  const errors: string[] = []

  const schemaVersion = input['schema_version']
  if (typeof schemaVersion !== 'string' || !/^1\.\d+$/.test(schemaVersion)) {
    errors.push('schema_version must be a supported 1.x version (currently "1.0").')
  }
  if (typeof input['id'] !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(input['id'])) {
    errors.push('id must be a stable slug (lowercase letters, digits and hyphens).')
  }
  if (typeof input['name'] !== 'string' || input['name'].trim() === '') {
    errors.push('name is required.')
  }
  if (input['license'] !== undefined
    && (typeof input['license'] !== 'string' || !LICENCES.some((l) => l.id === input['license']))) {
    errors.push(`license must be one of: ${LICENCES.map((l) => l.id).join(', ')}.`)
  }
  if (input['revision'] !== undefined
    && (typeof input['revision'] !== 'number' || !Number.isInteger(input['revision']) || input['revision'] < 1)) {
    errors.push('revision must be a positive integer.')
  }
  if (input['description'] !== undefined && typeof input['description'] !== 'string') {
    errors.push('description must be a string.')
  }
  if (input['author'] !== undefined && typeof input['author'] !== 'string') {
    errors.push('author must be a string.')
  }

  const persona = input['persona']
  if (!isRecord(persona)) {
    errors.push('persona must be an object with entrypoint and files.')
  } else {
    if (persona['entrypoint'] !== 'persona.md') {
      errors.push('persona.entrypoint must be "persona.md".')
    }
    const files = persona['files']
    if (!Array.isArray(files) || files.some((f) => typeof f !== 'string')) {
      errors.push('persona.files must be an array of file paths.')
    } else {
      const seen = new Set<string>()
      for (const f of files as string[]) {
        if (f.startsWith('/') || f.includes('\\') || f.split('/').includes('..')) {
          errors.push(`persona.files entry "${f}" is not a safe relative path.`)
        }
        if (seen.has(f)) errors.push(`persona.files entry "${f}" is duplicated.`)
        seen.add(f)
      }
    }
  }

  const metadata = input['metadata']
  if (metadata !== undefined) {
    if (!isRecord(metadata)) {
      errors.push('metadata must be an object.')
    } else {
      if (metadata['tags'] !== undefined
        && (!Array.isArray(metadata['tags']) || (metadata['tags'] as unknown[]).some((t) => typeof t !== 'string'))) {
        errors.push('metadata.tags must be an array of strings.')
      }
      if (metadata['category'] !== undefined && typeof metadata['category'] !== 'string') {
        errors.push('metadata.category must be a string.')
      }
      for (const tierKey of ['skills', 'required_skills', 'recommended_skills', 'optional_skills'] as const) {
        const refs = metadata[tierKey]
        if (refs !== undefined && (!Array.isArray(refs) || refs.some((r) => !isRecord(r) || typeof r['slug'] !== 'string'))) {
          errors.push(`metadata.${tierKey} must be an array of {slug, username?} references.`)
        }
      }
    }
  }

  return errors
}

export function parseManifestYaml(text: string): PersonaManifestYaml {
  let parsed: unknown
  try {
    parsed = parseYaml(text)
  } catch {
    throw new PersonaImportError(['manifest.yaml could not be parsed as YAML.'])
  }
  const errors = validatePersonaManifest(parsed)
  if (errors.length > 0) throw new PersonaImportError(errors)
  return parsed as PersonaManifestYaml
}
