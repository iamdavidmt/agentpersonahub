import { describe, it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createApp } from '../../src/app.js'
import { InMemoryRegistry, createSeededRegistry, withUnifiedSkills } from '../../src/store/registry.js'
import { importPersonaBundle } from '@agenthub/shared'
import type { PersonaRecord } from '@agenthub/shared'

type ToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
  structuredContent?: Record<string, unknown>
}
function resultJson(result: ToolResult): unknown {
  const data = result.structuredContent ?? (result.content[0]?.text ? JSON.parse(result.content[0].text) : undefined)
  return Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown }).items : data
}


describe('registry skills', () => {
  it('stores, dedupes and returns skills on create/update', async () => {
    const registry = new InMemoryRegistry()
    const agent = await registry.createPersona('localdev', {
      name: 'Rob',
      description: 'Advisor',
      skills: [
        { username: 'alice', slug: 'web-research', name: 'Web Research' },
        { username: 'alice', slug: 'web-research' },
      ],
    })
    expect(agent.skills).toEqual([
      { username: 'alice', slug: 'web-research', name: 'Web Research' },
    ])

    const updated = await registry.updatePersona(agent.id, 'localdev', {
      skills: [{ username: 'alice', slug: 'code-review' }],
    })
    expect(updated?.revision).toBe(2)
    expect(updated?.skills).toEqual([{ username: 'alice', slug: 'code-review' }])

  })

  it('rejects invalid skill references', async () => {
    const registry = new InMemoryRegistry()
    await expect(registry.createPersona('localdev', {
      name: 'Bad', description: 'x',
      skills: [{ slug: 'Not A Slug!' }],
    })).rejects.toMatchObject({ code: 'INVALID_REQUIRED_SKILL' })
    await expect(registry.createPersona('localdev', {
      name: 'Bad2', description: 'x',
      skills: [{ username: 'Bad User!', slug: 'ok-slug' }],
    })).rejects.toMatchObject({ code: 'INVALID_REQUIRED_SKILL' })
  })

  it('merges legacy tier fields into one deduped skills list', async () => {
    const merged = withUnifiedSkills({
      id: 'a1', slug: 'legacy', username: 'alice', name: 'Legacy', description: 'x',
      tags: [], revision: 1,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      skills: [{ username: 'alice', slug: 'web-research' }],
      requiredSkills: [{ username: 'alice', slug: 'web-research' }, { username: 'alice', slug: 'code-review' }],
      recommendedSkills: [{ username: 'alice', slug: 'code-review' }],
      optionalSkills: [{ slug: 'summarize' }],
    } as PersonaRecord)
    expect(merged.skills).toEqual([
      { username: 'alice', slug: 'web-research' },
      { username: 'alice', slug: 'code-review' },
      { slug: 'summarize' },
    ])
    expect(merged).not.toHaveProperty('requiredSkills')
    expect(merged).not.toHaveProperty('recommendedSkills')
    expect(merged).not.toHaveProperty('optionalSkills')

    // Legacy tier names in a manifest.json bundle merge the same way on import.
    const imported = importPersonaBundle({
      'manifest.json': JSON.stringify({
        name: 'Legacy', description: 'x',
        requiredSkills: [{ username: 'alice', slug: 'web-research' }],
        recommendedSkills: [{ username: 'alice', slug: 'code-review' }],
        optionalSkills: [{ username: 'alice', slug: 'web-research' }, { slug: 'summarize' }],
      }),
    })
    expect(imported.skills).toEqual([
      { username: 'alice', slug: 'web-research' },
      { username: 'alice', slug: 'code-review' },
      { slug: 'summarize' },
    ])
  })

  it('seeds the Research Assistant with its skills', async () => {
    const registry = await createSeededRegistry()
    const agent = await registry.getPersonaBySlug('alice', 'research-assistant')
    expect(agent?.skills).toEqual(expect.arrayContaining([
      expect.objectContaining({ username: 'alice', slug: 'web-research' }),
      expect.objectContaining({ username: 'alice', slug: 'code-review' }),
    ]))
    expect(agent).not.toHaveProperty('requiredSkills')
  })
})

describe('REST + MCP skills', () => {
  it('round-trips through REST create', async () => {
    const app = createApp({ registry: await createSeededRegistry() })
    const res = await app.request('/personas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Needs Skills', description: 'x',
        skills: [{ username: 'alice', slug: 'web-research' }],
      }),
    })
    expect(res.status).toBe(201)
    const agent = await res.json() as PersonaRecord
    expect(agent.skills?.[0]?.slug).toBe('web-research')

    const bad = await app.request('/personas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bad', description: 'x', skills: [{ slug: 'NOPE!' }] }),
    })
    expect(bad.status).toBe(400)
  })

  it('sets and updates skills via MCP, bumping revision', async () => {
    const registry = await createSeededRegistry()
    const server = createMcpServer(registry, 'localdev')
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'required-skills-test', version: '0.0.1' })
    await server.connect(st)
    await client.connect(ct)
    try {
      const created = resultJson(await client.callTool({
        name: 'create_persona',
        arguments: {
          name: 'MCP Rob', description: 'Advisor',
          skills: [{ username: 'alice', slug: 'web-research' }],
        },
      }) as ToolResult) as PersonaRecord
      expect(created.skills?.[0]?.slug).toBe('web-research')

      const updated = resultJson(await client.callTool({
        name: 'update_persona',
        arguments: { personaId: created.id, skills: [{ username: 'alice', slug: 'code-review' }] },
      }) as ToolResult) as PersonaRecord
      expect(updated.revision).toBe(2)
      expect(updated.skills?.[0]?.slug).toBe('code-review')

      const persona = resultJson(await client.callTool({
        name: 'get_persona', arguments: { id: created.slug },
      }) as ToolResult) as {
        skills?: Array<{ slug: string }>
      }
      expect(persona.skills?.[0]?.slug).toBe('code-review')

      const multi = resultJson(await client.callTool({
        name: 'create_persona',
        arguments: {
          name: 'Multi MCP', description: 'x',
          skills: [{ username: 'alice', slug: 'code-review' }, { slug: 'summarize' }],
        },
      }) as ToolResult) as PersonaRecord
      expect(multi.skills?.map((s) => s.slug)).toEqual(['code-review', 'summarize'])
      const multiPersona = resultJson(await client.callTool({
        name: 'get_persona', arguments: { id: multi.slug },
      }) as ToolResult) as { skills?: Array<{ slug: string }> }
      expect(multiPersona.skills?.map((s) => s.slug)).toEqual(['code-review', 'summarize'])
    } finally {
      await client.close()
    }
  })
})
