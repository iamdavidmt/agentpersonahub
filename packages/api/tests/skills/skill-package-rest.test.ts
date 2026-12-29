import { describe, it, expect } from 'vitest'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { createApp } from '../../src/app.js'
import { parseZipEntries } from '../../src/utils/zip.js'
import { zipStore } from '@agenthub/shared'

describe('REST API for skill package files, import, and export (Phase 1)', () => {
  it('supports nested files, binary upload/download, listing, and deletion', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const pngBase64 = Buffer.from(pngBytes).toString('base64')

    // Create skill with nested text + binary file
    const createRes = await app.request('/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'alice' },
      body: JSON.stringify({
        name: 'Package Skill',
        description: 'Full package',
        instructions: 'See docs/v1/guide.md',
        files: [
          { path: 'docs/v1/guide.md', content: '# V1 Guide' },
          { path: 'assets/logo.png', content: pngBase64, encoding: 'base64' },
        ],
      }),
    })
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { id: string; slug: string }

    // List files
    const listRes = await app.request(`/skills/${created.id}/files`)
    expect(listRes.status).toBe(200)
    const listed = (await listRes.json()) as { revision: number; files: Array<{ path: string; size: number; encoding: string }> }
    expect(listed.revision).toBe(1)
    expect(listed.files.map((f) => f.path)).toEqual(['assets/logo.png', 'docs/v1/guide.md'])
    expect(listed.files[0]).toMatchObject({ encoding: 'base64', size: pngBytes.length })

    // Download binary file raw
    const binRes = await app.request(`/skills/${created.id}/files/assets/logo.png?download=1`)
    expect(binRes.status).toBe(200)
    expect(binRes.headers.get('Content-Type')).toBe('image/png')
    expect(binRes.headers.get('Content-Disposition')).toContain('logo.png')
    expect(new Uint8Array(await binRes.arrayBuffer())).toEqual(pngBytes)

    // Upload a new file via PUT (raw text) — unrelated files preserved, revision bumped
    const putRes = await app.request(`/skills/${created.id}/files/scripts/nested/run.sh`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/x-shellscript', 'X-Username': 'bob' },
      body: 'echo "hello"',
    })
    expect(putRes.status).toBe(200)
    const afterPut = (await putRes.json()) as { revision: number; files: Array<{ path: string }> }
    expect(afterPut.revision).toBe(2)
    expect(afterPut.files.map((f) => f.path)).toEqual([
      'assets/logo.png',
      'docs/v1/guide.md',
      'scripts/nested/run.sh',
    ])

    // Historical revision 1 file listing does not include rev 2 file
    const rev1List = await app.request(`/skills/${created.id}/files?revision=1`)
    expect(rev1List.status).toBe(200)
    const rev1Data = (await rev1List.json()) as { files: Array<{ path: string }> }
    expect(rev1Data.files.map((f) => f.path)).toEqual(['assets/logo.png', 'docs/v1/guide.md'])

    // Delete a single file
    const delRes = await app.request(`/skills/${created.id}/files/docs/v1/guide.md`, {
      method: 'DELETE',
      headers: { 'X-Username': 'bob' },
    })
    expect(delRes.status).toBe(200)
    const afterDel = (await delRes.json()) as { skill: { revision: number; files: Array<{ path: string }> } }
    expect(afterDel.skill.revision).toBe(3)
    expect(afterDel.skill.files.map((f) => f.path)).toEqual(['assets/logo.png', 'scripts/nested/run.sh'])
  })

  it('exports portable ZIP and imports raw ZIP preserving nested + binary files', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })

    const binBytes = new Uint8Array([1, 2, 3, 250, 251, 252])
    const createRes = await app.request('/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Username': 'alice' },
      body: JSON.stringify({
        name: 'Zip Roundtrip',
        description: 'Portable ZIP test',
        instructions: 'Run scripts/run.sh',
        files: [
          { path: 'assets/data.bin', content: Buffer.from(binBytes).toString('base64'), encoding: 'base64' },
          { path: 'scripts/run.sh', content: '#!/bin/sh\necho ok\n' },
        ],
      }),
    })
    const created = (await createRes.json()) as { id: string }

    // Portable ZIP export omits manifest.json while keeping SKILL.md + files
    const portableZipRes = await app.request(`/skills/${created.id}/export?format=zip&portable=true`)
    expect(portableZipRes.status).toBe(200)
    expect(portableZipRes.headers.get('Content-Type')).toBe('application/zip')
    const zipBytes = new Uint8Array(await portableZipRes.arrayBuffer())
    const entries = parseZipEntries(zipBytes)
    expect(Object.keys(entries).sort()).toEqual(['SKILL.md', 'assets/data.bin', 'scripts/run.sh'])
    expect(entries['assets/data.bin']).toEqual(binBytes)

    // Re-import the portable ZIP via POST /skills/import
    const importRes = await app.request('/skills/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'X-Username': 'carol' },
      body: Buffer.from(zipBytes),
    })
    expect(importRes.status).toBe(201)
    const imported = (await importRes.json()) as {
      name: string
      provenance?: { source: string }
      files: Array<{ path: string; content: string; encoding: string }>
    }
    expect(imported.name).toBe('Zip Roundtrip')
    expect(imported.provenance?.source).toBe('zip')
    expect(imported.files.find((f) => f.path === 'assets/data.bin')?.content).toBe(
      Buffer.from(binBytes).toString('base64'),
    )
  })

  it('rejects zip-slip traversal and unsafe paths on ZIP import and file endpoints', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })

    const evilZip = zipStore({
      'SKILL.md': '---\nname: "Evil"\ndescription: "Bad"\n---\n',
      '../outside.txt': 'pwned',
    })
    const res = await app.request('/skills/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'X-Username': 'mallory' },
      body: Buffer.from(evilZip),
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { message: string }
    expect(body.message).toContain('Invalid ZIP entry path')

    const created = await registry.createSkill('alice', {
      name: 'Safe Skill',
      description: 'desc',
    })

    const badPut = await app.request(`/skills/${created.id}/files/..%2Fsecret.txt`, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain', 'X-Username': 'mallory' },
      body: 'nope',
    })
    expect(badPut.status).toBe(400)
  })

  it('enforces workspace isolation on skill package file endpoints', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })
    const ws = await registry.createWorkspace('alice', { name: 'Private WS' })
    const skill = await registry.createSkill('alice', {
      name: 'WS Skill',
      description: 'Scoped',
      scope: 'workspace',
      workspaceId: ws.id,
      files: [{ path: 'references/secret.md', content: 'secret' }],
    })

    // Without workspace header, file endpoints return 404
    const noWsRes = await app.request(`/skills/${skill.id}/files/references/secret.md`)
    expect(noWsRes.status).toBe(404)

    // With workspace header, file endpoints succeed
    const withWsRes = await app.request(`/skills/${skill.id}/files/references/secret.md`, {
      headers: { 'X-Workspace-Id': ws.id },
    })
    expect(withWsRes.status).toBe(200)
    expect(await withWsRes.text()).toBe('secret')
  })
})
