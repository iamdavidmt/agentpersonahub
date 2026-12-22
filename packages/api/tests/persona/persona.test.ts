import { describe, it, expect } from 'vitest'
import { createApp } from '../../src/app.js'
import { createSeededRegistry, InMemoryRegistry, withUnifiedSkills } from '../../src/store/registry.js'
import { personaExportSourceFromRecord, renderPersonaMarkdown } from '@agenthub/shared'
import type { PersonaRecord } from '@agenthub/shared'

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})


describe('registry persona canonicalisation', () => {
  it('normalises legacy personas on create and derives mirrors', async () => {
    const registry = new InMemoryRegistry()
    const agent = await registry.createPersona('localdev', {
      name: 'Rachel Persona',
      description: 'x',
      persona: { name: 'Rachel', personality: 'Curious', objectives: ['Cite'] },
    })
    expect(agent.persona?.personalityProfile?.summary).toBe('Curious')
    expect(agent.persona?.purpose?.objectives).toEqual(['Cite'])
    expect(agent.persona?.personality).toBe('Curious')
  })

  it('rejects a persona carrying harness keys', async () => {
    const registry = new InMemoryRegistry()
    await expect(registry.createPersona('localdev', {
      name: 'Bad', description: 'x',
      persona: { name: 'Bad', skills: [] } as never,
    })).rejects.toMatchObject({ code: 'INVALID_PERSONA' })
  })

  it('rejects a persona with wrong field types on update', async () => {
    const registry = new InMemoryRegistry()
    const agent = await registry.createPersona('localdev', { name: 'A', description: 'x' })
    await expect(registry.updatePersona(agent.id, 'localdev', {
      persona: { name: 'A', personality: 42 } as never,
    })).rejects.toMatchObject({ code: 'INVALID_PERSONA' })
  })
})

describe('persona export/import REST', () => {
  it('exports a bundle and markdown for an agent', async () => {
    const registry = await createSeededRegistry()
    const app = createApp({ registry })
    const created = await (await app.request('/personas', json({
      name: 'Rob',
      description: 'Advisor',
      persona: { name: 'Rob', audience: { primary: 'PMs', relationship: 'advisor' }, expertise: { primary: ['Product'] } },
    }))).json() as PersonaRecord

    const bundleRes = await app.request(`/personas/${created.id}/persona/export`)
    expect(bundleRes.status).toBe(200)
    const bundle = await bundleRes.json() as { files: Record<string, string>; manifest: { slug: string; persona?: { audience?: { primary?: string } } } }
    expect(bundle.files['persona.md']).toContain('## Audience')
    expect(bundle.manifest.persona?.audience?.primary).toBe('PMs')

    const mdRes = await app.request(`/personas/${created.id}/persona/export?format=markdown`)
    expect(mdRes.status).toBe(200)
    expect(await mdRes.text()).toContain('slug: rob')

    // Any caller's agent exports; unknown ids 404.
    const missing = await app.request('/personas/no-such-id/persona/export')
    expect(missing.status).toBe(404)
  })

  it('imports a persona.md without losing its structure', async () => {
    const registry = await createSeededRegistry()
    const app = createApp({ registry })
    const markdown = renderPersonaMarkdown({
      slug: 'rob',
      name: 'Rob',
      description: 'Product advisor',
      persona: {
        name: 'Rob',
        audience: { primary: 'PMs', relationship: 'mentor' },
        personalityProfile: { traits: ['Calm'] },
        expertise: { primary: ['Discovery'] },
      },
    })
    const res = await app.request('/personas/import', json({ files: { 'persona.md': markdown } }))
    expect(res.status).toBe(201)
    const agent = await res.json() as PersonaRecord
    expect(agent.name).toBe('Rob')
    expect(agent.persona?.audience?.primary).toBe('PMs')
    expect(agent.persona?.audience?.relationship).toBe('mentor')
    expect(agent.persona?.expertise?.primary).toEqual(['Discovery'])
    expect(agent.persona?.personalityProfile?.traits).toEqual(['Calm'])
  })

  it('rejects an invalid import bundle with 400', async () => {
    const app = createApp({ registry: await createSeededRegistry() })
    const res = await app.request('/personas/import', json({ files: {} }))
    expect(res.status).toBe(400)
    const empty = await app.request('/personas/import', json({ files: { 'persona.md': 'no frontmatter here' } }))
    expect(empty.status).toBe(400)
  })

  it('rejects creating an agent whose persona embeds skills', async () => {
    const app = createApp({ registry: await createSeededRegistry() })
    const res = await app.request('/personas', json({
      name: 'Bad', description: 'x', persona: { name: 'Bad', skills: [] },
    }))
    expect(res.status).toBe(400)
  })

  it('derives structured persona from flat top-level persona fields on read and export', () => {
    const flatAgent = {
      id: 'alex-1',
      slug: 'alex-lead',
      username: 'alex',
      name: 'alex-lead',
      description: 'Tech lead for an example project',
      role: 'Tech Lead',
      purpose: 'Empower developers and teams.',
      identity: 'I am Alex, a tech lead.',
      personality: 'Experienced, pragmatic, and approachable.',
      audience: 'Developers and engineering teams.',
      expertise: 'TypeScript 5.9, AWS SDK (DynamoDB, S3), Vue 3',
      tags: [],
      createdAt: '2026-12-17T13:18:35.755Z',
      updatedAt: '2026-12-17T13:18:35.755Z',
    } as unknown as PersonaRecord

    const normalized = withUnifiedSkills(flatAgent)
    expect(normalized.persona?.role?.title).toBe('Tech Lead')
    expect(normalized.persona?.purpose?.mission).toBe('Empower developers and teams.')
    expect(normalized.persona?.identity?.summary).toBe('I am Alex, a tech lead.')
    expect(normalized.persona?.personalityProfile?.summary).toBe('Experienced, pragmatic, and approachable.')
    expect(normalized.persona?.audience?.primary).toBe('Developers and engineering teams.')
    expect(normalized.persona?.expertise?.primary).toEqual([
      'TypeScript 5.9',
      'AWS SDK (DynamoDB, S3)',
      'Vue 3',
    ])

    const md = renderPersonaMarkdown(personaExportSourceFromRecord(flatAgent))
    expect(md).toContain('## Role')
    expect(md).toContain('Tech Lead')
    expect(md).toContain('## Audience')
    expect(md).toContain('AWS SDK (DynamoDB, S3)')

    const bare = withUnifiedSkills({
      id: 'bare-1',
      slug: 'bare',
      username: 'alice',
      name: 'Bare',
      description: 'Minimal',
      tags: [],
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    })
    expect(bare.persona).toBeUndefined()
  })
})
