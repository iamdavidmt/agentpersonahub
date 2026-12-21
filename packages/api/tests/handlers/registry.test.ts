import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, type AppDeps } from '../../src/app.js'
import { createSeededRegistry } from '../../src/store/registry.js'
import type { PersonaRecord, Skill } from '@agenthub/shared'

async function makeApp() {
  const registry = await createSeededRegistry()
  const deps: AppDeps = { registry }
  return { app: createApp(deps), registry }
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('GET / (service info)', () => {
  it('advertises the MCP endpoint', async () => {
    const { app } = await makeApp()
    const res = await app.request('/')
    expect(res.status).toBe(200)
    const body = await res.json() as { mcp: string; usernameHeader: string }
    expect(body.mcp).toBe('/mcp')
    expect(body.usernameHeader).toBe('x-username')
    expect(body).not.toHaveProperty('authDisabled')
  })
})

describe('Personas REST', () => {
  it('lists only public agents by default', async () => {
    const { app } = await makeApp()
    const res = await app.request('/personas')
    const agents = await res.json() as PersonaRecord[]
    const names = agents.map((a) => a.name)
    expect(names).toContain('Research Assistant')
    expect(names).toContain('Local Assistant')
    expect(names).not.toContain('My Draft Persona')
  })

  it('searches agents', async () => {
    const { app } = await makeApp()
    const res = await app.request('/personas?search=research')
    const agents = await res.json() as PersonaRecord[]
    expect(agents.map((a) => a.name)).toEqual(['Research Assistant'])
  })

  it('returns an agent by username/slug to any caller and 404s unknown slugs', async () => {
    const { app } = await makeApp()
    const ok = await app.request('/personas/alice/research-assistant')
    expect(ok.status).toBe(200)
    const body = await ok.json() as PersonaRecord
    expect(body.name).toBe('Research Assistant')

    const missing = await app.request('/personas/alice/no-such-agent')
    expect(missing.status).toBe(404)
  })

  it('creates an agent stamped with the caller username', async () => {
    const { app } = await makeApp()
    const res = await app.request('/personas', json({ name: 'New Persona', description: 'Fresh' }))
    expect(res.status).toBe(201)
    const agent = await res.json() as PersonaRecord
    expect(agent.slug).toBe('new-persona')
    expect(agent.username).toBe('anonymous')

    const mine = await (await app.request('/personas?scope=mine')).json() as PersonaRecord[]
    expect(mine.map((a) => a.name)).toContain('New Persona')
  })

  it('rejects an agent without a name', async () => {
    const { app } = await makeApp()
    const res = await app.request('/personas', json({ description: 'no name' }))
    expect(res.status).toBe(400)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('VALIDATION_ERROR')
  })

  it('creates an agent directly (no publish step exists)', async () => {
    const { app } = await makeApp()
    const created = await (await app.request('/personas', json({ name: 'Pub Me', description: 'x' }))).json() as PersonaRecord

    const pubList = await (await app.request('/personas')).json() as PersonaRecord[]
    expect(pubList.map((a) => a.name)).toContain('Pub Me')

    const gone = await app.request(`/personas/${created.id}/publish`, json({ licence: 'MIT' }))
    expect(gone.status).toBe(404)
  })

  it('deletes an owned agent', async () => {
    const { app } = await makeApp()
    const created = await (await app.request('/personas', json({ name: 'Bye', description: 'x' }))).json() as PersonaRecord
    const res = await app.request(`/personas/${created.id}`, { method: 'DELETE' })
    expect(res.status).toBe(200)
    const gone = await app.request(`/personas/localdev/${created.slug}`)
    expect(gone.status).toBe(404)
  })
})

describe('Skills REST', () => {
  it('lists public skills and returns one by username/slug', async () => {
    const { app } = await makeApp()
    const skills = await (await app.request('/skills')).json() as Skill[]
    expect(skills.map((s) => s.name)).toContain('Web Research')
    const one = await app.request('/skills/alice/web-research')
    expect(one.status).toBe(200)
    expect(((await one.json()) as Skill).name).toBe('Web Research')
  })

  it('creates a skill with a licence as metadata', async () => {
    const { app } = await makeApp()
    const created = await (await app.request('/skills', json({ name: 'My Skill', description: 'does things', instructions: 'Do it.', licence: 'MIT' }))).json() as Skill
    expect(created.licence).toBe('MIT')

    const mine = await (await app.request('/skills?scope=mine')).json() as Skill[]
    expect(mine.map((s) => s.name)).toContain('My Skill')
  })
})

describe('identity + audit log', () => {
  const asAda = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Username': 'ada' },
    body: JSON.stringify(body),
  })

  it('stamps the creator from the X-Username header and audit-logs it', async () => {
    const { app } = await makeApp()
    const res = await app.request('/personas', asAda({ name: 'Ada Persona', description: 'x' }))
    expect(res.status).toBe(201)
    const agent = await res.json() as PersonaRecord
    expect(agent.username).toBe('ada')

    const audit = await (await app.request('/audit?username=ada')).json() as Array<Record<string, unknown>>
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ username: 'ada', action: 'persona.create', entityId: agent.id, entitySlug: 'ada-persona' })

    // scope=mine follows the declared username
    const mine = await (await app.request('/personas?scope=mine', { headers: { 'X-Username': 'ada' } })).json() as PersonaRecord[]
    expect(mine.map((a) => a.name)).toContain('Ada Persona')
  })

  it('seeds audit entries for the demo content', async () => {
    const { app } = await makeApp()
    const audit = await (await app.request('/audit?limit=500')).json() as Array<{ username: string; action: string }>
    expect(audit.length).toBeGreaterThan(0)
    expect(audit.every((e) => e.username.length > 0)).toBe(true)
    expect(audit.some((e) => e.username === 'agentpersonahub' && e.action === 'skill.create')).toBe(true)
  })

  it('has no user accounts: /users/me is gone, mutations need no credentials', async () => {
    const { app } = await makeApp()
    expect((await app.request('/users/me')).status).toBe(404)
    const created = await app.request('/skills', json({ name: 'No Auth Skill', description: 'x' }))
    expect(created.status).toBe(201)
  })
})
