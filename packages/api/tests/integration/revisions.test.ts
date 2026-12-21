import { describe, it, expect } from 'vitest'
import { createApp } from '../../src/app.js'
import { InMemoryRegistry, createSeededRegistry } from '../../src/store/registry.js'
import type { PersonaRecord, Skill } from '@agenthub/shared'

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
const put = (body: unknown): RequestInit => ({
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})


describe('registry revisions', () => {
  it('records revision 1 on create and bumps on change, with snapshots', async () => {
    const registry = new InMemoryRegistry()
    const agent = await registry.createPersona('localdev', { name: 'A', description: 'v1' })
    expect(agent.revision).toBe(1)

    const updated = await registry.updatePersona(agent.id, 'localdev', { description: 'v2' })
    expect(updated?.revision).toBe(2)
    expect(updated?.description).toBe('v2')

    const revisions = await registry.listPersonaRevisions(agent.id)
    expect(revisions.map((r) => r.revision)).toEqual([1, 2])
    expect(revisions[0]?.description).toBe('v1')
    expect(revisions[1]?.description).toBe('v2')
  })

  it('does not bump the revision when a save changes nothing', async () => {
    const registry = new InMemoryRegistry()
    const agent = await registry.createPersona('localdev', { name: 'A', description: 'same' })
    const again = await registry.updatePersona(agent.id, 'localdev', { description: 'same', name: 'A' })
    expect(again?.revision).toBe(1)
    expect(await registry.listPersonaRevisions(agent.id)).toHaveLength(1)
  })

  it('versions skill saves the same way', async () => {
    const registry = new InMemoryRegistry()
    const skill = await registry.createSkill('localdev', { name: 'S', description: 'x', instructions: 'one' })
    expect(skill.revision).toBe(1)
    const updated = await registry.updateSkill(skill.id, 'localdev', { instructions: 'two' })
    expect(updated?.revision).toBe(2)
    const revisions = await registry.listSkillRevisions(skill.id)
    expect(revisions.map((r) => [r.revision, r.instructions])).toEqual([[1, 'one'], [2, 'two']])
  })

  it('resolves revisions by slug for latest and numbered refs (registry)', async () => {
    const registry = new InMemoryRegistry()
    const agent = await registry.createPersona('localdev', { name: 'Alpha Persona', description: 'v1' })
    await registry.updatePersona(agent.id, 'localdev', { name: 'Beta Persona', description: 'v2' })

    const latest = await registry.getPersonaAtRevision('localdev', 'beta-persona', 'latest')
    expect(latest?.revision).toBe(2)
    expect(latest?.description).toBe('v2')

    const first = await registry.getPersonaAtRevision('localdev', 'beta-persona', 1)
    expect(first?.revision).toBe(1)
    expect(first?.description).toBe('v1')
    expect(first?.name).toBe('Alpha Persona')

    // The slug the agent carried at revision 1 still resolves that revision.
    const historical = await registry.getPersonaAtRevision('localdev', 'alpha-persona', 1)
    expect(historical?.revision).toBe(1)
    expect(historical?.slug).toBe('alpha-persona')

    expect(await registry.getPersonaAtRevision('localdev', 'beta-agent', 99)).toBeUndefined()
    expect(await registry.getPersonaRevisionById(agent.id, 1)).toMatchObject({ revision: 1, description: 'v1' })
    expect((await registry.getPersonaRevisionById(agent.id, 'latest'))?.revision).toBe(2)
  })

  it('resolves skill revisions the same way (registry)', async () => {
    const registry = new InMemoryRegistry()
    const skill = await registry.createSkill('localdev', { name: 'Alpha Skill', description: 's1', instructions: 'one' })
    await registry.updateSkill(skill.id, 'localdev', { instructions: 'two' })

    expect((await registry.getSkillAtRevision('localdev', 'alpha-skill', 'latest'))?.instructions).toBe('two')
    expect(await registry.getSkillAtRevision('localdev', 'alpha-skill', 1)).toMatchObject({
      revision: 1,
      instructions: 'one',
    })
    expect((await registry.getSkillRevisionById(skill.id, 2))?.instructions).toBe('two')
    expect(await registry.getSkillRevisionById(skill.id, 42)).toBeUndefined()
  })
})

describe('REST revisions + llms.txt', () => {
  it('serves revision history to any caller (no creator-only leftover)', async () => {
    const registry = await createSeededRegistry()
    const app = createApp({ registry })
    const created = await (await app.request('/personas', json({ name: 'Rev Me', description: 'one' }))).json() as PersonaRecord
    await app.request(`/personas/${created.id}`, put({ description: 'two' }))

    const mine = await app.request(`/personas/${created.id}/revisions`)
    expect(mine.status).toBe(200)
    const revisions = await mine.json() as Array<{ revision: number; description: string }>
    expect(revisions.map((r) => [r.revision, r.description])).toEqual([[1, 'one'], [2, 'two']])

    // Alice's agent: a non-creator caller can still read its revision history,
    // so anyone viewing the agent can reference the revision they want.
    const aliceAgents = await registry.listPersonas({ username: 'alice' })
    const alices = aliceAgents[0]!
    const other = await app.request(`/personas/${alices.id}/revisions`, { headers: { 'X-Username': 'mallory' } })
    expect(other.status).toBe(200)
    expect(((await other.json()) as Array<{ revision: number }>).map((r) => r.revision)).toEqual([1])
  })

  it('serves an agent at /latest and /<revision> via REST', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })
    const created = await (await app.request('/personas', json({ name: 'Ref Me', description: 'one' }))).json() as PersonaRecord
    await app.request(`/personas/${created.id}`, put({ description: 'two' }))

    const latest = await app.request(`/personas/anonymous/ref-me/latest`)
    expect(latest.status).toBe(200)
    expect(await latest.json()).toMatchObject({ revision: 2, description: 'two' })

    const first = await app.request(`/personas/anonymous/ref-me/1`)
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ revision: 1, description: 'one' })

    const vStyles = await app.request(`/personas/anonymous/ref-me/v1`)
    expect(vStyles.status).toBe(200)
    expect(((await vStyles.json()) as PersonaRecord).revision).toBe(1)

    // No segment still means latest (backwards compatible).
    const bare = await app.request(`/personas/anonymous/ref-me`)
    expect(((await bare.json()) as PersonaRecord).revision).toBe(2)

    expect((await app.request(`/personas/anonymous/ref-me/99`)).status).toBe(404)
    const malformed = await app.request(`/personas/anonymous/ref-me/bogus`)
    expect(malformed.status).toBe(400)
    expect(((await malformed.json()) as { code: string }).code).toBe('VALIDATION_ERROR')
    const missing = await app.request(`/personas/anonymous/ref-me/99`)
    expect(((await missing.json()) as { message: string }).message).toContain('Persona revision not found')
  })

  it('serves a skill at /latest and /<revision> via REST', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })
    const created = await (await app.request('/skills', json({ name: 'Ref Skill', description: 'one', instructions: 'first' }))).json() as Skill
    await app.request(`/skills/${created.id}`, put({ instructions: 'second' }))

    const latest = await app.request(`/skills/anonymous/ref-skill/latest`)
    expect(await latest.json()).toMatchObject({ revision: 2, instructions: 'second' })
    const first = await app.request(`/skills/anonymous/ref-skill/1`)
    expect(await first.json()).toMatchObject({ revision: 1, instructions: 'first' })
    expect((await app.request(`/skills/anonymous/ref-skill/nope`)).status).toBe(400)
    expect((await app.request(`/skills/anonymous/ref-skill/7`)).status).toBe(404)
  })

  it('exports the persona bundle at a referenced revision', async () => {
    const registry = new InMemoryRegistry()
    const app = createApp({ registry })
    const created = await (await app.request('/personas', json({ name: 'Export Me', description: 'one' }))).json() as PersonaRecord
    await app.request(`/personas/${created.id}`, put({ description: 'two' }))

    const pinned = await app.request(`/personas/${created.id}/persona/export?format=markdown&revision=1`)
    expect(pinned.status).toBe(200)
    expect(await pinned.text()).toContain('revision: 1')

    const latest = await app.request(`/personas/${created.id}/persona/export?format=markdown&revision=latest`)
    expect(await latest.text()).toContain('revision: 2')

    expect((await app.request(`/personas/${created.id}/persona/export?revision=99`)).status).toBe(404)
    expect((await app.request(`/personas/${created.id}/persona/export?revision=bogus`)).status).toBe(400)
  })

  it('serves skill revisions', async () => {
    const registry = await createSeededRegistry()
    const app = createApp({ registry })
    const created = await (await app.request('/skills', json({ name: 'Rev Skill', description: 'one' }))).json() as Skill
    await app.request(`/skills/${created.id}`, put({ description: 'two' }))
    const res = await app.request(`/skills/${created.id}/revisions`)
    expect(res.status).toBe(200)
    expect(((await res.json()) as Array<{ revision: number }>).map((r) => r.revision)).toEqual([1, 2])
  })

  it('serves agent instructions at /llms.txt', async () => {
    const app = createApp({ registry: await createSeededRegistry() })
    const res = await app.request('/llms.txt')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/plain')
    const text = await res.text()
    expect(text).toContain('/mcp')
    expect(text).toContain('get_persona_record')
    expect(text).toContain('audit')
    expect(text).not.toContain('use_skill')
    expect(text).toContain('revision')
    // Explicit full URLs (not just relative paths), incl. this llms.txt URL
    expect(text).toContain('http://localhost/llms.txt')
    expect(text).toMatch(/MCP endpoint \(full URL\): http:\/\/localhost\/mcp/)
    expect(text).toContain('reachable from the machine running your agent')
    expect(text).toContain('second connection')
    // First step on connecting: read the bootstrap skill before other work
    expect(text).toContain('get_skill')
    expect(text).toContain('agentpersonahub')
    expect(text).not.toContain('agenthub')
    expect(text).toContain('using-agent-persona-hub')
    expect(text).toContain('Using Agent Persona Hub')
  })
})
