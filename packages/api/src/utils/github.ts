import {
  importSkillBundle,
  normalizeSkillFilePath,
  type ImportedSkill,
  type SkillPackageLimits,
} from '@agenthub/shared'
import { parseZipEntries } from './zip.js'

const MAX_GITHUB_ARCHIVE_BYTES = 16 * 1024 * 1024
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
    if (parts[2] === 'tree' && parts.length >= 4) {
      ref = ref ?? decodeURIComponent(parts[3]!)
      if (parts.length > 4) {
        subPath = subPath ?? parts.slice(4).map(decodeURIComponent).join('/')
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

export async function importSkillFromGitHub(
  input: { url?: string | undefined; repo?: string | undefined; ref?: string | undefined; path?: string | undefined },
  options?: { fetchFn?: FetchLike | undefined; limits?: Partial<SkillPackageLimits> | undefined },
): Promise<ImportedSkill> {
  const target = parseGitHubSkillSource(input)
  const fetchFn = options?.fetchFn ?? globalThis.fetch
  const refPart = target.ref ? `/${encodeURIComponent(target.ref)}` : ''
  const archiveUrl = `https://api.github.com/repos/${target.owner}/${target.repo}/zipball${refPart}`

  const res = await fetchFn(archiveUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'agenthub-skill-importer',
    },
  })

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

  const allEntries = parseZipEntries(zipBytes, options?.limits)
  let scopedEntries = allEntries
  if (target.path) {
    const prefix = `${target.path}/`
    scopedEntries = {}
    for (const [entryPath, data] of Object.entries(allEntries)) {
      if (entryPath.startsWith(prefix)) {
        scopedEntries[entryPath.slice(prefix.length)] = data
      }
    }
    if (Object.keys(scopedEntries).length === 0) {
      throw new GitHubImportError(`Subdirectory "${target.path}" not found in GitHub repository.`, 404)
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
