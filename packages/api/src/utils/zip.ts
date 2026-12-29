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

/**
 * Parse a ZIP archive (store method 0 and deflate method 8) into a map of
 * validated relative paths -> raw Uint8Array payloads.
 * Enforces zip-slip protection and uncompressed size/count limits.
 */
export function parseZipEntries(
  zipBytes: Uint8Array,
  limits?: Partial<SkillPackageLimits>,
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

  if (entryCount > maxEntries) {
    throw new SkillImportError(`ZIP archive contains too many entries (max ${resolved.maxFiles} package files).`)
  }
  if (centralOffset + centralSize > eocdOffset) {
    throw new SkillImportError('Invalid ZIP archive: corrupt central directory bounds.')
  }

  const decoder = new TextDecoder('utf-8', { fatal: false })
  const rawEntries: Array<{ path: string; data: Uint8Array }> = []
  let cursor = centralOffset
  let totalBytes = 0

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

    if (uncompressedSize > maxEntryBytes) {
      throw new SkillImportError(`ZIP entry "${safeName}" exceeds the ${maxEntryBytes} byte limit.`)
    }
    totalBytes += uncompressedSize
    if (totalBytes > maxTotalBytes) {
      throw new SkillImportError(`ZIP archive total uncompressed size exceeds the ${resolved.maxTotalBytes} byte limit.`)
    }

    if (localHeaderOffset + 30 > centralOffset) {
      throw new SkillImportError(`Invalid ZIP archive: bad local header offset for "${safeName}".`)
    }
    if (view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_SIG) {
      throw new SkillImportError(`Invalid ZIP archive: bad local header signature for "${safeName}".`)
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true)
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > centralOffset) {
      throw new SkillImportError(`Invalid ZIP archive: truncated payload for "${safeName}".`)
    }

    const compressed = zipBytes.subarray(dataStart, dataEnd)
    let data: Uint8Array
    if (method === 0) {
      data = new Uint8Array(compressed)
    } else if (method === 8) {
      data = new Uint8Array(inflateRawSync(compressed, { maxOutputLength: maxEntryBytes }))
    } else {
      throw new SkillImportError(`Unsupported ZIP compression method (${method}) for "${safeName}".`)
    }

    if (data.length > maxEntryBytes) {
      throw new SkillImportError(`ZIP entry "${safeName}" exceeds the ${maxEntryBytes} byte limit.`)
    }
    rawEntries.push({ path: safeName, data })
  }

  // Strip a single common top-level directory (e.g. GitHub/macOS archive wrapper)
  // if SKILL.md is not already at the root.
  let entries = rawEntries
  const hasRootSkillMd = rawEntries.some((e) => e.path.toLowerCase() === 'skill.md')
  if (!hasRootSkillMd && rawEntries.length > 0) {
    const firstSlash = rawEntries[0]!.path.indexOf('/')
    if (firstSlash > 0) {
      const prefix = rawEntries[0]!.path.slice(0, firstSlash + 1)
      if (rawEntries.every((e) => e.path.startsWith(prefix) && e.path.length > prefix.length)) {
        entries = rawEntries.map((e) => ({ path: e.path.slice(prefix.length), data: e.data }))
      }
    }
  }

  const out: Record<string, Uint8Array> = {}
  for (const entry of entries) {
    if (Object.prototype.hasOwnProperty.call(out, entry.path)) {
      throw new SkillImportError(`Duplicate file path "${entry.path}" in ZIP archive.`)
    }
    out[entry.path] = entry.data
  }
  return out
}
