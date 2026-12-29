import { describe, it, expect } from 'vitest'
import { zipStore } from '@agenthub/shared'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { createSkillRoutes } from '../../src/handlers/skills.js'
import { GitHubImportError, importSkillFromGitHub, parseGitHubSkillSource, type FetchLike } from '../../src/utils/github.js'

function mockFetchForZip(zipBytes: Uint8Array, status = 200): FetchLike {
  return async () =>
    new Response(status === 200 ? Buffer.from(zipBytes) : 'error', {
      status,
      headers: status === 200 ? { 'content-type': 'application/zip' } : {},
    })
}

describe('GitHub skill snapshot import (Phase 4)', () => {
  it('parses GitHub URLs with tree/ref/subdir and rejects unsafe targets', () => {
    expect(parseGitHubSkillSource({ url: 'https://github.com/acme/skills/tree/main/skills/my-skill' })).toEqual({
      owner: 'acme',
      repo: 'skills',
      ref: 'main',
      path: 'skills/my-skill',
    })

    expect(() => parseGitHubSkillSource({ url: 'https://evil.com/acme/skills' })).toThrow(GitHubImportError)
    expect(() => parseGitHubSkillSource({ repo: 'acme/skills', path: '../secrets' })).toThrow(GitHubImportError)
  })

  it('imports a subdirectory snapshot with binary + nested files and records provenance', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const archive = zipStore({
      'acme-skills-abc1234/README.md': 'repo readme',
      'acme-skills-abc1234/skills/analyzer/SKILL.md':
        '---\nname: "Repo Analyzer"\ndescription: "Analyzes repos"\n---\n\nRun scripts/check.sh\n',
      'acme-skills-abc1234/skills/analyzer/scripts/check.sh': 'echo ok',
      'acme-skills-abc1234/skills/analyzer/assets/icon.png': pngBytes,
    })

    const registry = new InMemoryRegistry()
    const routes = createSkillRoutes(registry, { githubFetch: mockFetchForZip(archive) })

    const res = await routes.request('/import/github', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'alice' },
      body: JSON.stringify({
        url: 'https://github.com/acme/skills/tree/v1.0.0/skills/analyzer',
      }),
    })
    expect(res.status).toBe(201)
    const created = (await res.json()) as {
      name: string
      provenance?: { source: string; repo?: string; ref?: string; path?: string; importedAt: string }
      files: Array<{ path: string; encoding?: string }>
    }
    expect(created.name).toBe('Repo Analyzer')
    expect(created.provenance).toMatchObject({
      source: 'github',
      repo: 'acme/skills',
      ref: 'v1.0.0',
      path: 'skills/analyzer',
    })
    expect(created.files.map((f) => f.path)).toEqual(['assets/icon.png', 'scripts/check.sh'])
    expect(created.files[0]?.encoding).toBe('base64')
  })

  it('returns clear errors for 404, 429 rate limit, missing subdir, and unsafe zip-slip', async () => {
    await expect(
      importSkillFromGitHub(
        { repo: 'acme/missing' },
        { fetchFn: mockFetchForZip(new Uint8Array(), 404) },
      ),
    ).rejects.toThrow(/not found/i)

    await expect(
      importSkillFromGitHub(
        { repo: 'acme/limited' },
        { fetchFn: mockFetchForZip(new Uint8Array(), 429) },
      ),
    ).rejects.toThrow(/rate limit/i)

    const noSubdirZip = zipStore({
      'acme-skills-abc1234/SKILL.md': '---\nname: "Root"\ndescription: "d"\n---\n',
    })
    await expect(
      importSkillFromGitHub(
        { repo: 'acme/skills', path: 'skills/nonexistent' },
        { fetchFn: mockFetchForZip(noSubdirZip) },
      ),
    ).rejects.toThrow(/Subdirectory "skills\/nonexistent" not found/)

    const evilZip = zipStore({
      'acme-skills-abc1234/SKILL.md': '---\nname: "Evil"\ndescription: "d"\n---\n',
      '../outside.txt': 'pwned',
    })
    await expect(
      importSkillFromGitHub(
        { repo: 'acme/skills' },
        { fetchFn: mockFetchForZip(evilZip) },
      ),
    ).rejects.toThrow(/Invalid ZIP entry path/)
  })
})
