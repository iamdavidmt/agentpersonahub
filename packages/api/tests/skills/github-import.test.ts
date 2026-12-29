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

    expect(parseGitHubSkillSource({ url: 'https://github.com/acme/skills/blob/main/skills/my-skill/SKILL.md' })).toEqual({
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

  it('imports a subdirectory from a large repo ZIP with many unrelated files', async () => {
    const files: Record<string, string> = {
      'acme-monorepo-abc/skills/target/SKILL.md': '---\nname: "Target"\ndescription: "In big repo"\n---\n',
      'acme-monorepo-abc/skills/target/references/guide.md': '# Guide',
    }
    for (let i = 0; i < 150; i++) {
      files[`acme-monorepo-abc/other-packages/pkg-${i}/file.txt`] = `unrelated ${i}`
    }
    const bigZip = zipStore(files)

    const imported = await importSkillFromGitHub(
      { repo: 'acme/monorepo', path: 'skills/target' },
      { fetchFn: mockFetchForZip(bigZip) },
    )
    expect(imported.name).toBe('Target')
    expect(imported.files?.map((f) => f.path)).toEqual(['references/guide.md'])
  })

  it('imports a subdirectory via GitHub Contents API without downloading the full repo zipball', async () => {
    const mockContentsFetch: FetchLike = async (input) => {
      const url = String(input)
      if (url.includes('/zipball')) {
        throw new Error('Should not download zipball when Contents API succeeds')
      }
      if (url.endsWith('/contents/skills/my-skill?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'SKILL.md',
              path: 'skills/my-skill/SKILL.md',
              size: 56,
              download_url: 'https://raw.githubusercontent.com/acme/big-repo/main/skills/my-skill/SKILL.md',
            },
            {
              type: 'dir',
              name: 'scripts',
              path: 'skills/my-skill/scripts',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/contents/skills/my-skill/scripts?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              type: 'file',
              name: 'run.sh',
              path: 'skills/my-skill/scripts/run.sh',
              size: 7,
              download_url: 'https://raw.githubusercontent.com/acme/big-repo/main/skills/my-skill/scripts/run.sh',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url.endsWith('/SKILL.md')) {
        return new Response('---\nname: "Contents Skill"\ndescription: "Via API"\n---\n', { status: 200 })
      }
      if (url.endsWith('/run.sh')) {
        return new Response('echo hi', { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }

    const imported = await importSkillFromGitHub(
      { url: 'https://github.com/acme/big-repo/tree/main/skills/my-skill' },
      { fetchFn: mockContentsFetch },
    )
    expect(imported.name).toBe('Contents Skill')
    expect(imported.files?.map((f) => f.path)).toEqual(['scripts/run.sh'])
    expect(imported.files?.[0]?.content).toBe('echo hi')
  })

  it('auto-selects skills/<repo> when importing a large repo root URL with >maxFiles entries', async () => {
    const files: Record<string, string> = {
      'acme-my-skill-abc/SKILL.md': '---\nname: "Root"\ndescription: "Root"\n---\n',
      'acme-my-skill-abc/skills/my-skill/SKILL.md': '---\nname: "Packaged Skill"\ndescription: "Clean subset"\n---\n',
      'acme-my-skill-abc/skills/my-skill/references/guide.md': '# Guide',
    }
    for (let i = 0; i < 120; i++) {
      files[`acme-my-skill-abc/corpus/doc-${i}.txt`] = `doc ${i}`
    }
    const bigZip = zipStore(files)

    const imported = await importSkillFromGitHub(
      { url: 'https://github.com/acme/my-skill' },
      { fetchFn: mockFetchForZip(bigZip) },
    )
    expect(imported.name).toBe('Packaged Skill')
    expect(imported.provenance?.path).toBe('skills/my-skill')
    expect(imported.files?.map((f) => f.path)).toEqual(['references/guide.md'])
  })
})
