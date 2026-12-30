import { createHash } from 'node:crypto'
import type { SkillFile, SkillFileEncoding } from '@agenthub/shared'
import { decodeSkillFileBytes } from '@agenthub/shared'

/** Maximum payload string length per DynamoDB blob chunk (well below 400 KB item limit). */
export const DYNAMO_BLOB_CHUNK_CHARS = 200 * 1024

/** Inline file threshold: files larger than this (or when cumulative inline size exceeds it) are externalized. */
export const INLINE_SKILL_FILE_THRESHOLD_BYTES = 16 * 1024

/** Maximum total inline file bytes kept on a single skill metadata/revision item. */
export const MAX_INLINE_SKILL_FILES_TOTAL_BYTES = 64 * 1024

export interface StoredSkillBlob {
  content: string
  encoding: SkillFileEncoding
}

/**
 * Abstraction for persisting skill package file payloads outside the main
 * skill metadata / revision item (essential for DynamoDB's 400 KB item limit).
 */
export interface SkillFileStore {
  putBlob(skillId: string, content: string, encoding: SkillFileEncoding): Promise<string>
  getBlob(skillId: string, storageRef: string): Promise<StoredSkillBlob | undefined>
  deleteSkillBlobs(skillId: string): Promise<void>
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function chunkBlobContent(content: string, maxChunkChars = DYNAMO_BLOB_CHUNK_CHARS): string[] {
  if (content.length === 0) return ['']
  const chunks: string[] = []
  for (let i = 0; i < content.length; i += maxChunkChars) {
    chunks.push(content.slice(i, i + maxChunkChars))
  }
  return chunks
}

export class InMemorySkillFileStore implements SkillFileStore {
  private blobs = new Map<string, Map<string, StoredSkillBlob>>()

  async putBlob(skillId: string, content: string, encoding: SkillFileEncoding): Promise<string> {
    const digest = sha256Hex(decodeSkillFileBytes(content, encoding))
    const storageRef = `blob:${digest}`
    let perSkill = this.blobs.get(skillId)
    if (!perSkill) {
      perSkill = new Map()
      this.blobs.set(skillId, perSkill)
    }
    perSkill.set(storageRef, { content, encoding })
    return storageRef
  }

  async getBlob(skillId: string, storageRef: string): Promise<StoredSkillBlob | undefined> {
    return this.blobs.get(skillId)?.get(storageRef)
  }

  async deleteSkillBlobs(skillId: string): Promise<void> {
    this.blobs.delete(skillId)
  }
}

/**
 * Externalize large or binary files into `fileStore` so the parent Skill /
 * SkillRevision item never approaches DynamoDB's 400 KB limit.
 */
export async function externalizeSkillFiles(
  skillId: string,
  files: SkillFile[] | undefined,
  fileStore: SkillFileStore,
): Promise<SkillFile[] | undefined> {
  if (!files || files.length === 0) return files
  let inlineBytes = 0
  const out: SkillFile[] = []
  for (const file of files) {
    const encoding: SkillFileEncoding = file.encoding ?? 'utf8'
    const size = file.size ?? decodeSkillFileBytes(file.content, encoding).length
    const shouldExternalize =
      encoding === 'base64' ||
      size > INLINE_SKILL_FILE_THRESHOLD_BYTES ||
      inlineBytes + size > MAX_INLINE_SKILL_FILES_TOTAL_BYTES

    if (shouldExternalize && file.content) {
      const storageRef = await fileStore.putBlob(skillId, file.content, encoding)
      out.push({
        ...file,
        encoding,
        size,
        content: '',
        storageRef,
      })
    } else {
      inlineBytes += size
      out.push({
        ...file,
        encoding,
        size,
      })
    }
  }
  return out
}

/**
 * Hydrate any externalized `storageRef` files back to full `SkillFile` objects.
 * Embedded legacy files (without `storageRef`) are returned as-is.
 */
export async function hydrateSkillFiles(
  skillId: string,
  files: SkillFile[] | undefined,
  fileStore: SkillFileStore,
): Promise<SkillFile[] | undefined> {
  if (!files || files.length === 0) return files
  const out: SkillFile[] = []
  for (const file of files) {
    if (file.storageRef) {
      const blob = await fileStore.getBlob(skillId, file.storageRef)
      if (blob) {
        out.push({
          ...file,
          content: blob.content,
          encoding: blob.encoding,
        })
        continue
      }
    }
    out.push(file)
  }
  return out
}
