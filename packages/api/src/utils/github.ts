import {
  DEFAULT_SKILL_PACKAGE_LIMITS,
  importSkillBundle,
  normalizeSkillFilePath,
  resolveSkillPackageLimits,
  type ImportedSkill,
  type SkillPackageLimits,
} from '@agenthub/shared'
import { listZipEntryPaths, parseZipEntries } from './zip.js'

const MAX_GITHUB_ARCHIVE_BYTES = 64 * 1024 * 1024
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/

export class GitHubImportError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'GitHubImportError'
    this.status = status
  }
}

export interface GitHubSkillTarget {
  owner: string
  repo: string
  ref?: string
  path?: string
}

export function parseGitHubSkillSource(input: {
  url?: string | undefined
  repo?: string | undefined
  ref?: string | undefined
  path?: string | undefined
}): GitHubSkillTarget {
  let owner = ''
  let repo = ''
  let ref = input.ref?.trim() || undefined
  let subPath = input.path?.trim() || undefined

  if (input.url?.trim()) {
    let parsed: URL
    try {
      parsed = new URL(input.url.trim())
    } catch {
      throw new GitHubImportError('Invalid GitHub URL.')
    }
    if (parsed.protocol !== 'https:' || (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com')) {
      throw new GitHubImportError('Only public https://github.com/ URLs are supported.')
    }
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')
    if (parts.length < 2) {
      throw new GitHubImportError('GitHub URL must include owner and repository (https://github.com/owner/repo).')
    }
    owner = parts[0]!
    repo = parts[1]!.replace(/\.git$/, '')
    if ((parts[2] === 'tree' || parts[2] === 'blob') && parts.length >= 4) {
      ref = ref ?? decodeURIComponent(parts[3]!)
      if (parts.length > 4) {
        let joined = parts.slice(4).map(decodeURIComponent).join('/')
        if (parts[2] === 'blob' && joined.toLowerCase().endsWith('/skill.md')) {
          joined = joined.slice(0, -'/skill.md'.length)
        } else if (parts[2] === 'blob' && joined.toLowerCase() === 'skill.md') {
          joined = ''
        }
        subPath = subPath ?? (joined || undefined)
      }
    }
  } else if (input.repo?.trim()) {
    const parts = input.repo.trim().replace(/^\/+|\/+$/g, '').split('/')
    if (parts.length !== 2) {
      throw new GitHubImportError('repo must be in "owner/repo" format.')
    }
    owner = parts[0]!
    repo = parts[1]!.replace(/\.git$/, '')
  } else {
    throw new GitHubImportError('Either url or repo is required.')
  }

  if (!SAFE_SEGMENT.test(owner) || !SAFE_SEGMENT.test(repo) || owner === '..' || repo === '..') {
    throw new GitHubImportError('Invalid GitHub owner or repository name.')
  }

  if (subPath) {
    if (subPath.includes('\\') || subPath.includes('\0')) {
      throw new GitHubImportError(`Invalid subdirectory path "${subPath}".`)
    }
    const clean = normalizeSkillFilePath(subPath).replace(/^\/+|\/+$/g, '')
    if (!clean || clean.split('/').some((p) => p === '' || p === '.' || p === '..')) {
      throw new GitHubImportError(`Invalid subdirectory path "${subPath}".`)
    }
    subPath = clean
  }

  return { owner, repo, ...(ref ? { ref } : {}), ...(subPath ? { path: subPath } : {}) }
}

export type FetchLike = typeof fetch

interface GitHubContentItem {
  type: 'file' | 'dir' | string
  name: string
  path: string
  size?: number
  download_url?: string | null
  content?: string
  encoding?: string
}

const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'agenthub-skill-importer',
}

async function fetchSubdirViaContentsApi(
  target: GitHubSkillTarget,
  fetchFn: FetchLike,
  limits: SkillPackageLimits,
): Promise<Record<string, Uint8Array> | null> {
  if (!target.path) return null
  const basePrefix = `${target.path}/`
  const entries: Record<string, Uint8Array> = {}
  let fileCount = 0
  let totalBytes = 0

  const walk = async (repoPath: string): Promise<boolean> => {
    const encodedPath = repoPath.split('/').map(encodeURIComponent).join('/')
    const refQuery = target.ref ? `?ref=${encodeURIComponent(target.ref)}` : ''
    const url = `https://api.github.com/repos/${target.owner}/${target.repo}/contents/${encodedPath}${refQuery}`
    const res = await fetchFn(url, { headers: GITHUB_HEADERS })

    if (res.status === 404) {
      throw new GitHubImportError(
        `Subdirectory "${target.path}" not found in GitHub repository (${target.owner}/${target.repo}${target.ref ? `@${target.ref}` : ''}).`,
        404,
      )
    }
    if (res.status === 403 || res.status === 429) {
      throw new GitHubImportError('GitHub API rate limit exceeded or repository is not publicly accessible.', 429)
    }
    if (!res.ok) return false

    const ct = (res.headers.get('content-type') ?? '').toLowerCase()
    if (!ct.includes('json')) return false

    const data = (await res.json()) as unknown
    if (!Array.isArray(data)) return false

    for (const item of data as GitHubContentItem[]) {
      if (item.type === 'dir') {
        const ok = await walk(item.path)
        if (!ok) return false
        continue
      }
      if (item.type !== 'file') continue

      const relPath = item.path.startsWith(basePrefix) ? item.path.slice(basePrefix.length) : item.name
      fileCount += 1
      if (fileCount > limits.maxFiles + 16) {
        throw new GitHubImportError(`Skill package exceeds the ${limits.maxFiles} file limit.`)
      }
      if (typeof item.size === 'number' && item.size > limits.maxFileBytes) {
        throw new GitHubImportError(`File "${relPath}" exceeds the ${limits.maxFileBytes} byte limit.`)
      }

      let bytes: Uint8Array
      if (item.download_url) {
        const fileRes = await fetchFn(item.download_url, { headers: { 'User-Agent': 'agenthub-skill-importer' } })
        if (!fileRes.ok) {
          throw new GitHubImportError(`Failed to download "${relPath}" from GitHub (status ${fileRes.status}).`, 502)
        }
        bytes = new Uint8Array(await fileRes.arrayBuffer())
      } else if (typeof item.content === 'string' && item.encoding === 'base64') {
        bytes = new Uint8Array(Buffer.from(item.content.replace(/\s+/g, ''), 'base64'))
      } else {
        continue
      }

      if (bytes.length > limits.maxFileBytes) {
        throw new GitHubImportError(`File "${relPath}" exceeds the ${limits.maxFileBytes} byte limit.`)
      }
      totalBytes += bytes.length
      if (totalBytes > limits.maxTotalBytes + 512 * 1024) {
        throw new GitHubImportError(`Total package file size exceeds the ${limits.maxTotalBytes} byte limit.`)
      }
      entries[relPath] = bytes
    }
    return true
  }

  const ok = await walk(target.path)
  if (!ok) return null
  if (Object.keys(entries).length === 0) {
    throw new GitHubImportError(`Subdirectory "${target.path}" not found in GitHub repository.`, 404)
  }
  return entries
}

export async function importSkillFromGitHub(
  input: { url?: string | undefined; repo?: string | undefined; ref?: string | undefined; path?: string | undefined },
  options?: { fetchFn?: FetchLike | undefined; limits?: Partial<SkillPackageLimits> | undefined },
): Promise<ImportedSkill> {
  const target = parseGitHubSkillSource(input)
  const fetchFn = options?.fetchFn ?? globalThis.fetch
  const resolvedLimits = resolveSkillPackageLimits(options?.limits ?? DEFAULT_SKILL_PACKAGE_LIMITS)

  // Prefer the GitHub Contents API for subdirectory imports so large monorepos
  // don't need to download or scan the entire repository zipball.
  let scopedEntries = await fetchSubdirViaContentsApi(target, fetchFn, resolvedLimits)

  if (!scopedEntries) {
    const refPart = target.ref ? `/${encodeURIComponent(target.ref)}` : ''
    const archiveUrl = `https://api.github.com/repos/${target.owner}/${target.repo}/zipball${refPart}`

    const res = await fetchFn(archiveUrl, { headers: GITHUB_HEADERS })

    if (res.status === 404) {
      throw new GitHubImportError(
        `GitHub repository or ref not found (${target.owner}/${target.repo}${target.ref ? `@${target.ref}` : ''}).`,
        404,
      )
    }
    if (res.status === 403 || res.status === 429) {
      throw new GitHubImportError('GitHub API rate limit exceeded or repository is not publicly accessible.', 429)
    }
    if (!res.ok) {
      throw new GitHubImportError(`GitHub fetch failed with status ${res.status}.`, 502)
    }

    const contentLength = Number(res.headers.get('content-length') ?? '0')
    if (contentLength > MAX_GITHUB_ARCHIVE_BYTES) {
      throw new GitHubImportError(`GitHub archive exceeds the ${MAX_GITHUB_ARCHIVE_BYTES} byte limit.`)
    }

    const zipBytes = new Uint8Array(await res.arrayBuffer())
    if (zipBytes.length > MAX_GITHUB_ARCHIVE_BYTES) {
      throw new GitHubImportError(`GitHub archive exceeds the ${MAX_GITHUB_ARCHIVE_BYTES} byte limit.`)
    }

    let effectiveSubPath = target.path
    if (!effectiveSubPath) {
      const allPaths = listZipEntryPaths(zipBytes)
      if (allPaths.length > resolvedLimits.maxFiles + 16) {
        const preferred = `skills/${target.repo}`
        const hasPreferred = allPaths.some((p) => p.toLowerCase() === `${preferred.toLowerCase()}/skill.md`)
        if (hasPreferred) {
          effectiveSubPath = preferred
        } else {
          const skillDirs = allPaths
            .filter((p) => p.toLowerCase().endsWith('/skill.md'))
            .map((p) => p.slice(0, -'/skill.md'.length))
            .slice(0, 5)
          if (skillDirs.length > 0) {
            throw new GitHubImportError(
              `Repository has ${allPaths.length} files (max ${resolvedLimits.maxFiles} per skill). Import a specific skill subdirectory instead, e.g.: ${skillDirs.join(', ')}.`,
            )
          }
        }
      }
    }

    scopedEntries = parseZipEntries(zipBytes, options?.limits, effectiveSubPath, { ignoreScaffolding: true })
    if (effectiveSubPath && Object.keys(scopedEntries).length === 0) {
      throw new GitHubImportError(`Subdirectory "${effectiveSubPath}" not found in GitHub repository.`, 404)
    }
    if (effectiveSubPath && !target.path) {
      target.path = effectiveSubPath
    }
  }

  const imported = importSkillBundle(scopedEntries, options?.limits)
  imported.provenance = {
    source: 'github',
    repo: `${target.owner}/${target.repo}`,
    ...(target.ref ? { ref: target.ref } : {}),
    ...(target.path ? { path: target.path } : {}),
    importedAt: new Date().toISOString(),
  }
  return imported
}
