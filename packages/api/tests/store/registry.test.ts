import { describe, it, expect, beforeEach } from 'vitest'
import {
  InMemoryRegistry,
  createSeededRegistry,
  ensureAgentHubMcpSkill,
  slugify,
} from '../../src/store/registry.js'
import { AGENTHUB_MCP_SKILL } from '@agenthub/shared'

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Research Assistant')).toBe('research-assistant')
  })
  it('collapses repeated separators and trims', () => {
    expect(slugify('  My--Persona!!  v2 ')).toBe('my-persona-v2')
  })
  it('falls back to untitled for non-alphanumerics', () => {
    expect(slugify('!!!')).toBe('untitled')
  })
})

describe('InMemoryRegistry — agents', () => {
  let registry: InMemoryRegistry
  beforeEach(() => {
    registry = new InMemoryRegistry()
  })

  it('creates an agent with a derived slug and creator username', async () => {
    const agent = await registry.createPersona('localdev', {
      name: 'My Helper',
      description: 'Helps me',
    })
    expect(agent.slug).toBe('my-helper')
    expect(agent.username).toBe('localdev')
    expect(agent.tags).toEqual([])
  })

  it('makes slugs unique per creator username with a numeric suffix', async () => {
    const a = await registry.createPersona('localdev', { name: 'Helper', description: 'a' })
    const b = await registry.createPersona('localdev', { name: 'Helper', description: 'b' })
    expect(a.slug).toBe('helper')
    expect(b.slug).toBe('helper-2')
  })

  it('allows the same slug for different creator usernames', async () => {
    const a = await registry.createPersona('user-a', { name: 'Helper', description: 'a' })
    const b = await registry.createPersona('user-b', { name: 'Helper', description: 'b' })
    expect(a.slug).toBe(b.slug)
  })

  it('lists every agent and can filter by creator username', async () => {
    await registry.createPersona('localdev', { name: 'Secret', description: 'shh' })
    await registry.createPersona('localdev', { name: 'Open', description: 'hi' })
    const all = await registry.listPersonas({})
    expect(all.map((a) => a.name)).toEqual(expect.arrayContaining(['Secret', 'Open']))
    expect(await registry.listPersonas({ username: 'someone-else' })).toHaveLength(0)
  })

  it('searches agents by name/description and filters by tag', async () => {
    await registry.createPersona('localdev', {
      name: 'Research Bot',
      description: 'Finds papers',
      tags: ['research'],
    })
    await registry.createPersona('localdev', {
      name: 'Cook Bot',
      description: 'Finds recipes',
      tags: ['cooking'],
    })
    expect((await registry.listPersonas({ search: 'papers' })).map((a) => a.name)).toEqual(['Research Bot'])
    expect((await registry.listPersonas({ tag: 'cooking' })).map((a) => a.name)).toEqual(['Cook Bot'])
  })

  it('resolves an agent by creator username/slug for any caller', async () => {
    const agent = await registry.createPersona('owner1', { name: 'Mine', description: 'x' })
    expect((await registry.getPersonaBySlug('owner1', agent.slug))?.id).toBe(agent.id)
    expect(await registry.getPersonaBySlug('owner1', 'no-such-slug')).toBeUndefined()
  })

  it('lets any caller update or delete, audit-logged under the caller username', async () => {
    const agent = await registry.createPersona('owner-1', { name: 'Mine', description: 'x' })
    expect((await registry.updatePersona(agent.id, 'intruder', { description: 'changed' }))?.description).toBe('changed')
    expect(await registry.deletePersona(agent.id, 'intruder')).toBe(true)
    expect(await registry.getPersonaById(agent.id)).toBeUndefined()

    const entries = await registry.listAuditEntries()
    // Newest first
    expect(entries.map((e) => [e.username, e.action])).toEqual([
      ['intruder', 'persona.delete'],
      ['intruder', 'persona.update'],
      ['owner-1', 'persona.create'],
    ])
    expect(entries.find((e) => e.action === 'persona.create')).toMatchObject({ entityType: 'persona', entityId: agent.id, entitySlug: 'mine', entityUsername: 'owner-1' })
    // Newest first + username filter
    expect((await registry.listAuditEntries({ username: 'intruder' })).map((e) => e.action)).toEqual(['persona.delete', 'persona.update'])
  })

})

describe('InMemoryRegistry — skills', () => {
  let registry: InMemoryRegistry
  beforeEach(() => {
    registry = new InMemoryRegistry()
  })

  it('creates skills and lists them', async () => {
    const skill = await registry.createSkill('localdev', {
      name: 'Summarizer',
      description: 'Summarizes text',
      instructions: 'Be brief.',
    })
    expect(skill.username).toBe('localdev')
    expect(await registry.listSkills({})).toHaveLength(1)
    await registry.createSkill('localdev', {
      name: 'Open Skill',
      description: 'Summarizes openly',
    })
    const pub = await registry.listSkills({ search: 'open' })
    expect(pub.map((s) => s.name)).toEqual(['Open Skill'])
    // Creation is audit-logged under the creator username
    const entries = await registry.listAuditEntries({ entityType: 'skill' })
    expect(entries.map((e) => e.action)).toEqual(['skill.create', 'skill.create'])
    expect(entries[0]?.entitySlug).toBe('open-skill')
  })
})

describe('createSeededRegistry', () => {
  it('seeds a registry with another author', async () => {
    const registry = await createSeededRegistry()
    const names = (await registry.listPersonas({})).map((a) => a.name)
    expect(names).toContain('Research Assistant')
    expect(names).not.toContain('Alice Private Notes')
    expect((await registry.listPersonas({})).find((a) => a.name === 'Research Assistant')?.username).toBe('alice')
    expect((await registry.listSkills({})).length).toBeGreaterThan(0)
    expect((await registry.getPersonaBySlug('localdev', 'local-assistant'))?.name).toBe('Local Assistant')
  })

  it('stamps the seeded local agent with the localdev username', async () => {
    const registry = await createSeededRegistry()
    const mine = await registry.listPersonas({ username: 'localdev' })
    expect(mine.map((a) => a.name)).toContain('Local Assistant')
  })

  it('seeds the bootstrap Using Agent Persona Hub skill, created by agentpersonahub', async () => {
    const registry = await createSeededRegistry()
    const skill = await registry.getSkillBySlug(AGENTHUB_MCP_SKILL.username, AGENTHUB_MCP_SKILL.slug)
    expect(skill?.name).toBe(AGENTHUB_MCP_SKILL.name)
    // The instructions are the agent-facing MCP guide.
    expect(skill?.instructions).toContain('get_skill')
    expect(skill?.instructions).toContain('list_persona_records')
    expect(skill?.instructions).toContain('audit log')
    expect(skill?.instructions).not.toContain('use_skill')
  })

  it('ensureAgentHubMcpSkill installs the bootstrap skill on an empty registry, once', async () => {
    const registry = new InMemoryRegistry()
    const first = await ensureAgentHubMcpSkill(registry)
    expect(first.slug).toBe(AGENTHUB_MCP_SKILL.slug)
    // Second call (e.g. restart against an existing database) is a no-op:
    // no duplicate skill, no -2 slug.
    const second = await ensureAgentHubMcpSkill(registry)
    expect(second.id).toBe(first.id)
    const owned = await registry.listSkills({ username: first.username })
    expect(owned.filter((s) => s.slug === AGENTHUB_MCP_SKILL.slug)).toHaveLength(1)
  })
  it('ensureAgentHubMcpSkill migrates the legacy using-agenthub skill to the agentpersonahub handle', async () => {
    const registry = new InMemoryRegistry()
    const legacy = await registry.createSkill('agenthub', {
      name: 'Using AgentHub',
      description: 'old bootstrap skill',
      instructions: 'old instructions mentioning use_skill',
    })
    expect(legacy.slug).toBe('using-agenthub')

    const migrated = await ensureAgentHubMcpSkill(registry)
    expect(migrated.username).toBe('agentpersonahub')
    expect(migrated.slug).toBe('using-agent-persona-hub')
    expect(migrated.name).toBe('Using Agent Persona Hub')
    expect(migrated.instructions).toContain('Agent Persona Hub')
    // The legacy record is gone and the new handle holds the only bootstrap skill
    expect(await registry.getSkillById(legacy.id)).toBeUndefined()
    expect((await registry.listSkills({ username: 'agenthub' })).filter((s) => s.slug.includes('using-agent'))).toHaveLength(0)
    expect((await registry.listSkills({ username: 'agentpersonahub' })).filter((s) => s.slug === 'using-agent-persona-hub')).toHaveLength(1)
  })

  it('ensureAgentHubMcpSkill migrates a bootstrap skill stored under the old agenthub username', async () => {
    const registry = new InMemoryRegistry()
    const legacy = await registry.createSkill('agenthub', {
      name: 'Using Agent Persona Hub',
      description: 'bootstrap under the old username',
      instructions: 'old instructions',
    })
    expect(`${legacy.username}/${legacy.slug}`).toBe('agenthub/using-agent-persona-hub')

    const migrated = await ensureAgentHubMcpSkill(registry)
    expect(`${migrated.username}/${migrated.slug}`).toBe('agentpersonahub/using-agent-persona-hub')
    expect(await registry.getSkillBySlug('agenthub', 'using-agent-persona-hub')).toBeUndefined()
    expect((await registry.listSkills({})).filter((s) => s.slug === 'using-agent-persona-hub')).toHaveLength(1)
  })
})
