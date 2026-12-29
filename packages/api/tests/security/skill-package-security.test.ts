import { describe, it, expect } from 'vitest'
import { zipStore, MAX_SKILL_FILE_BYTES, MAX_SKILL_FILES } from '@agenthub/shared'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { createApp } from '../../src/app.js'

describe('Skill package security hardening (Cross-cutting)', () => {
  it('rejects zip-slip, backslash, drive-letter, and duplicate normalized paths on ZIP import', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })

    const vectors: Array<Record<string, string>> = [
      { 'SKILL.md': '---\nname: "x"\ndescription: "y"\n---\n', '../../etc/passwd': 'root' },
      { 'SKILL.md': '---\nname: "x"\ndescription: "y"\n---\n', 'scripts\\evil.sh': 'echo 1' },
      { 'SKILL.md': '---\nname: "x"\ndescription: "y"\n---\n', 'C:evil.txt': 'bad' },
      { 'SKILL.md': '---\nname: "x"\ndescription: "y"\n---\n', 'docs/a.md': '1', './docs/a.md': '2' },
    ]

    for (const files of vectors) {
      const zip = zipStore(files)
      const res = await app.request('/skills/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', 'X-Username': 'mallory' },
        body: Buffer.from(zip),
      })
      expect(res.status).toBe(400)
    }
  })

  it('rejects oversized individual files and excessive file counts', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })

    const tooBig = 'X'.repeat(MAX_SKILL_FILE_BYTES + 1)
    const bigRes = await app.request('/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'alice' },
      body: JSON.stringify({
        name: 'Too Big',
        description: 'desc',
        files: [{ path: 'references/huge.txt', content: tooBig }],
      }),
    })
    expect(bigRes.status).toBe(400)

    const tooMany = Array.from({ length: MAX_SKILL_FILES + 1 }, (_, i) => ({
      path: `references/f${i}.txt`,
      content: 'ok',
    }))
    const countRes = await app.request('/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'alice' },
      body: JSON.stringify({
        name: 'Too Many',
        description: 'desc',
        files: tooMany,
      }),
    })
    expect(countRes.status).toBe(400)
  })

  it('serves raw files with X-Content-Type-Options: nosniff and enforces workspace isolation on export', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })
    const ws = await registry.createWorkspace('alice', { name: 'Isolated' })

    const skill = await registry.createSkill('alice', {
      name: 'WS Pkg',
      description: 'desc',
      scope: 'workspace',
      workspaceId: ws.id,
      files: [{ path: 'assets/page.html', content: '<script>alert(1)</script>' }],
    })

    // Cannot export from outside workspace
    const unauthExport = await app.request(`/skills/${skill.id}/export?format=zip`)
    expect(unauthExport.status).toBe(404)

    // Inside workspace, raw download includes nosniff
    const rawFile = await app.request(`/skills/${skill.id}/files/assets/page.html`, {
      headers: { 'X-Workspace-Id': ws.id },
    })
    expect(rawFile.status).toBe(200)
    expect(rawFile.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
})
