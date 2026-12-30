import { inflateRawSync } from 'node:zlib'
import {
  DEFAULT_SKILL_PACKAGE_LIMITS,
  normalizeSkillFilePath,
  resolveSkillPackageLimits,
  SkillImportError,
  type SkillPackageLimits,
} from '@agenthub/shared'

const LOCAL_FILE_SIG = 0x04034b50
const CENTRAL_DIR_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50

function findEocd(buf: Uint8Array): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const minOffset = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i
  }
  return -1
}

function validateRawZipPath(rawName: string): string {
  if (!rawName || rawName.includes('\\') || rawName.includes('\0')) {
    throw new SkillImportError(`Invalid ZIP entry path "${rawName}".`)
  }
  const trimmed = normalizeSkillFilePath(rawName)
  if (
    !trimmed ||
    trimmed.startsWith('/') ||
    /^[A-Za-z]:/.test(trimmed) ||
    trimmed.includes('//')
  ) {
    throw new SkillImportError(`Invalid ZIP entry path "${rawName}".`)
  }
  const parts = trimmed.replace(/\/+$/, '').split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new SkillImportError(`Invalid ZIP entry path "${rawName}".`)
  }
  return trimmed
}

interface CentralEntry {
  path: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

/**
 * Parse a ZIP archive (store method 0 and deflate method 8) into a map of
 * validated relative paths -> raw Uint8Array payloads.
 * Enforces zip-slip protection and uncompressed size/count limits.
 * When `subPath` is provided, only entries under `<subPath>/` are extracted
 * and counted against package limits (after unwrapping a single top-level dir).
 */
const REPO_SCAFFOLDING_PREFIXES = [
  '.git/',
  '.github/',
  'node_modules/',
  '.agents/',
  '.claude-plugin/',
  '.codex-plugin/',
]

function isRepoScaffolding(path: string): boolean {
  const lower = path.toLowerCase()
  if (lower === '.ds_store' || lower.endsWith('/.ds_store')) return true
  return REPO_SCAFFOLDING_PREFIXES.some((p) => lower.startsWith(p))
}

export function listZipEntryPaths(zipBytes: Uint8Array): string[] {
  if (zipBytes.length < 22) return []
  const eocdOffset = findEocd(zipBytes)
  if (eocdOffset === -1) return []
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength)
  const entryCount = view.getUint16(eocdOffset + 10, true)
  const centralSize = view.getUint32(eocdOffset + 12, true)
  const centralOffset = view.getUint32(eocdOffset + 16, true)
  if (centralOffset + centralSize > eocdOffset) return []

  const decoder = new TextDecoder('utf-8', { fatal: false })
  const paths: string[] = []
  let cursor = centralOffset
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > centralOffset + centralSize) break
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIG) break
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const nameStart = cursor + 46
    const nameEnd = nameStart + nameLen
    if (nameEnd > centralOffset + centralSize) break
    const rawName = decoder.decode(zipBytes.subarray(nameStart, nameEnd))
    cursor = nameEnd + extraLen + commentLen
    const safe = validateRawZipPath(rawName)
    if (!safe.endsWith('/')) paths.push(safe)
  }

  const hasRootSkillMd = paths.some((p) => p.toLowerCase() === 'skill.md')
  if (!hasRootSkillMd && paths.length > 0) {
    const firstSlash = paths[0]!.indexOf('/')
    if (firstSlash > 0) {
      const prefix = paths[0]!.slice(0, firstSlash + 1)
      if (paths.every((p) => p.startsWith(prefix) && p.length > prefix.length)) {
        return paths.map((p) => p.slice(prefix.length))
      }
    }
  }
  return paths
}

export function parseZipEntries(
  zipBytes: Uint8Array,
  limits?: Partial<SkillPackageLimits>,
  subPath?: string,
  options?: { ignoreScaffolding?: boolean },
): Record<string, Uint8Array> {
  const resolved = resolveSkillPackageLimits(limits ?? DEFAULT_SKILL_PACKAGE_LIMITS)
  const maxEntries = resolved.maxFiles + 16
  const maxEntryBytes = resolved.maxFileBytes
  const maxTotalBytes = resolved.maxTotalBytes + 512 * 1024

  if (zipBytes.length < 22) {
    throw new SkillImportError('Invalid ZIP archive: file is too small.')
  }

  const eocdOffset = findEocd(zipBytes)
  if (eocdOffset === -1) {
    throw new SkillImportError('Invalid ZIP archive: end of central directory not found.')
  }

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength)
  const entryCount = view.getUint16(eocdOffset + 10, true)
  const centralSize = view.getUint32(eocdOffset + 12, true)
  const centralOffset = view.getUint32(eocdOffset + 16, true)

  if (!subPath && !options?.ignoreScaffolding && entryCount > maxEntries) {
    throw new SkillImportError(`ZIP archive contains too many entries (max ${resolved.maxFiles} package files).`)
  }
  if (centralOffset + centralSize > eocdOffset) {
    throw new SkillImportError('Invalid ZIP archive: corrupt central directory bounds.')
  }

  const decoder = new TextDecoder('utf-8', { fatal: false })
  const rawMeta: CentralEntry[] = []
  let cursor = centralOffset

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new SkillImportError('Invalid ZIP archive: truncated central directory entry.')
    }
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIG) {
      throw new SkillImportError('Invalid ZIP archive: bad central directory signature.')
    }

    const method = view.getUint16(cursor + 10, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const localHeaderOffset = view.getUint32(cursor + 42, true)

    const nameStart = cursor + 46
    const nameEnd = nameStart + nameLen
    if (nameEnd > centralOffset + centralSize) {
      throw new SkillImportError('Invalid ZIP archive: truncated entry filename.')
    }
    const rawName = decoder.decode(zipBytes.subarray(nameStart, nameEnd))
    cursor = nameEnd + extraLen + commentLen

    const safeName = validateRawZipPath(rawName)
    if (safeName.endsWith('/')) continue

    rawMeta.push({
      path: safeName,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    })
  }

  // Strip a single common top-level directory (e.g. GitHub/macOS archive wrapper)
  // if SKILL.md is not already at the root.
  let meta = rawMeta
  const hasRootSkillMd = rawMeta.some((e) => e.path.toLowerCase() === 'skill.md')
  if (!hasRootSkillMd && rawMeta.length > 0) {
    const firstSlash = rawMeta[0]!.path.indexOf('/')
    if (firstSlash > 0) {
      const prefix = rawMeta[0]!.path.slice(0, firstSlash + 1)
      if (rawMeta.every((e) => e.path.startsWith(prefix) && e.path.length > prefix.length)) {
        meta = rawMeta.map((e) => ({ ...e, path: e.path.slice(prefix.length) }))
      }
    }
  }

  if (subPath) {
    const subPrefix = `${subPath.replace(/^\/+|\/+$/g, '')}/`
    meta = meta
      .filter((e) => e.path.startsWith(subPrefix) && e.path.length > subPrefix.length)
      .map((e) => ({ ...e, path: e.path.slice(subPrefix.length) }))
  } else if (options?.ignoreScaffolding) {
    meta = meta.filter((e) => !isRepoScaffolding(e.path))
  }

  if (meta.length > maxEntries) {
    throw new SkillImportError(`ZIP archive contains too many entries (max ${resolved.maxFiles} package files).`)
  }

  const out: Record<string, Uint8Array> = {}
  let totalBytes = 0

  for (const entry of meta) {
    if (entry.uncompressedSize > maxEntryBytes) {
      throw new SkillImportError(`ZIP entry "${entry.path}" exceeds the ${maxEntryBytes} byte limit.`)
    }
    totalBytes += entry.uncompressedSize
    if (totalBytes > maxTotalBytes) {
      throw new SkillImportError(`ZIP archive total uncompressed size exceeds the ${resolved.maxTotalBytes} byte limit.`)
    }

    if (entry.localHeaderOffset + 30 > centralOffset) {
      throw new SkillImportError(`Invalid ZIP archive: bad local header offset for "${entry.path}".`)
    }
    if (view.getUint32(entry.localHeaderOffset, true) !== LOCAL_FILE_SIG) {
      throw new SkillImportError(`Invalid ZIP archive: bad local header signature for "${entry.path}".`)
    }
    const localNameLen = view.getUint16(entry.localHeaderOffset + 26, true)
    const localExtraLen = view.getUint16(entry.localHeaderOffset + 28, true)
    const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > centralOffset) {
      throw new SkillImportError(`Invalid ZIP archive: truncated payload for "${entry.path}".`)
    }

    const compressed = zipBytes.subarray(dataStart, dataEnd)
    let data: Uint8Array
    if (entry.method === 0) {
      data = new Uint8Array(compressed)
    } else if (entry.method === 8) {
      data = new Uint8Array(inflateRawSync(compressed, { maxOutputLength: maxEntryBytes }))
    } else {
      throw new SkillImportError(`Unsupported ZIP compression method (${entry.method}) for "${entry.path}".`)
    }

    if (data.length > maxEntryBytes) {
      throw new SkillImportError(`ZIP entry "${entry.path}" exceeds the ${maxEntryBytes} byte limit.`)
    }
    if (Object.prototype.hasOwnProperty.call(out, entry.path)) {
      throw new SkillImportError(`Duplicate file path "${entry.path}" in ZIP archive.`)
    }
    out[entry.path] = data
  }

  return out
}
