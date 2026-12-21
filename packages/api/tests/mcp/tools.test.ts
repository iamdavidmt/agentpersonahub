import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createSeededRegistry } from '../../src/store/registry.js'
import type { PersonaRecord } from '@agenthub/shared'

type ToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
  structuredContent?: Record<string, unknown>
}

function resultJson(result: ToolResult): unknown {
  const text = result.content.find((c) => c.type === 'text')?.text
  return text ? JSON.parse(text) : result.structuredContent
}

let client: Client | undefined

afterEach(async () => {
  await client?.close()
  client = undefined
})

async function connectClient() {
  const registry = await createSeededRegistry()
  const server = createMcpServer(registry, 'localdev')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'agenthub-test', version: '0.0.1' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return { client: client!, registry }
}

describe('MCP tools (in-memory transport)', () => {
  it('advertises registry tools', async () => {
    const { client } = await connectClient()
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    expect(names).toContain('list_persona_records')
    expect(names).toContain('get_persona_record')
    expect(names).toContain('create_persona')
    expect(names).toContain('delete_persona')
    expect(names).toContain('list_skills')
    expect(names).toContain('get_skill')
    expect(names).toContain('create_skill')
    expect(names).toContain('delete_skill')
    // Publishing/forking were removed: no such tools are advertised.
    expect(names).not.toContain('publish_agent')
    expect(names).not.toContain('fork_agent')
    expect(names).not.toContain('use_agent')
    expect(names).not.toContain('use_skill')
    expect(names).not.toContain('publish_skill')
    expect(names).not.toContain('fork_skill')
  })

  it('lists public agents without exposing private ones', async () => {
    const { client } = await connectClient()
    const result = await client.callTool({ name: 'list_persona_records', arguments: {} }) as ToolResult
    const agents = resultJson(result) as PersonaRecord[]
    expect(agents.map((a) => a.name)).toContain('Research Assistant')
    expect(agents.map((a) => a.name)).not.toContain('Alice Private Notes')
  })

  it('creates an agent via MCP that is visible in the shared registry', async () => {
    const { client, registry } = await connectClient()
    const result = await client.callTool({
      name: 'create_persona',
      arguments: { name: 'MCP Made', description: 'Created by an agent', tags: ['mcp'] },
    }) as ToolResult
    const agent = resultJson(result) as PersonaRecord
    expect(agent.slug).toBe('mcp-made')
    // Creator is stamped from the connection username
    expect(agent.username).toBe('localdev')
    expect((await registry.getPersonaById(agent.id))?.name).toBe('MCP Made')
    const audit = await registry.listAuditEntries({ username: 'localdev' })
    expect(audit.map((e) => e.action)).toContain('persona.create')
  })

  it('gets an agent by username and slug', async () => {
    const { client } = await connectClient()
    const result = await client.callTool({
      name: 'get_persona_record',
      arguments: { username: 'alice', slug: 'research-assistant' },
    }) as ToolResult
    expect((resultJson(result) as PersonaRecord).name).toBe('Research Assistant')
  })

  it('reads an agent at a referenced revision (latest, number, persona bundle)', async () => {
    const { client, registry } = await connectClient()
    const created = await registry.createPersona('alice', { name: 'Rev Persona', description: 'one' })
    await registry.updatePersona(created.id, 'alice', { description: 'two' })

    const latest = resultJson(await client.callTool({
      name: 'get_persona_record',
      arguments: { username: 'alice', slug: 'rev-persona', revision: 'latest' },
    }) as ToolResult) as PersonaRecord
    expect(latest).toMatchObject({ revision: 2, description: 'two' })

    const first = resultJson(await client.callTool({
      name: 'get_persona_record',
      arguments: { username: 'alice', slug: 'rev-persona', revision: 1 },
    }) as ToolResult) as PersonaRecord
    expect(first).toMatchObject({ revision: 1, description: 'one' })

    const byId = resultJson(await client.callTool({
      name: 'get_persona_record',
      arguments: { id: created.id, revision: 'v1' },
    }) as ToolResult) as PersonaRecord
    expect(byId.revision).toBe(1)

    const bundle = resultJson(await client.callTool({
      name: 'get_persona',
      arguments: { username: 'alice', slug: 'rev-persona', revision: 1 },
    }) as ToolResult) as { manifest: { revision?: number } }
    expect(bundle.manifest.revision).toBe(1)

    const missing = await client.callTool({
      name: 'get_persona_record',
      arguments: { username: 'alice', slug: 'rev-agent', revision: 99 },
    }) as ToolResult
    expect(missing.isError).toBe(true)
  })

  it('reads a skill at a referenced revision', async () => {
    const { client, registry } = await connectClient()
    const created = await registry.createSkill('alice', { name: 'Rev Skill', description: 'x', instructions: 'one' })
    await registry.updateSkill(created.id, 'alice', { instructions: 'two' })

    const first = resultJson(await client.callTool({
      name: 'get_skill',
      arguments: { username: 'alice', slug: 'rev-skill', revision: 1 },
    }) as ToolResult) as { revision?: number; instructions?: string }
    expect(first).toMatchObject({ revision: 1, instructions: 'one' })

    const latest = resultJson(await client.callTool({
      name: 'get_skill',
      arguments: { id: created.id, revision: 'latest' },
    }) as ToolResult) as { revision?: number; instructions?: string }
    expect(latest).toMatchObject({ revision: 2, instructions: 'two' })
  })

  it('returns an error result for an unknown agent', async () => {
    const { client } = await connectClient()
    const result = await client.callTool({
      name: 'get_persona_record',
      arguments: { id: 'does-not-exist' },
    }) as ToolResult
    expect(result.isError).toBe(true)
  })

  it('creates a skill via MCP stamped with the caller username', async () => {
    const { client, registry } = await connectClient()
    const created = resultJson(await client.callTool({
      name: 'create_skill',
      arguments: { name: 'Persona Skill', description: 'for agents', instructions: 'Step 1...', visibility: 'public' },
    }) as ToolResult) as { id: string; username: string }
    expect(created.username).toBe('localdev')
    expect((await registry.listSkills({})).map((s) => s.name)).toContain('Persona Skill')
  })
})
