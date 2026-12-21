import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createSeededRegistry } from '../../src/store/registry.js'
import type { PersonaRecord, Skill } from '@agenthub/shared'

type ToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
  structuredContent?: Record<string, unknown>
}
function resultJson(result: ToolResult): unknown {
  const data = result.structuredContent ?? (result.content[0]?.text ? JSON.parse(result.content[0].text) : undefined)
  return Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown }).items : data
}

let client: Client | undefined
afterEach(async () => { await client?.close() })

async function connectClient(username = 'localdev') {
  const registry = await createSeededRegistry()
  const server = createMcpServer(registry, username)
  const [ct, st] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'agenthub-test', version: '0.0.1' })
  await server.connect(st)
  await client.connect(ct)
  return { client: client!, registry }
}

describe('MCP get_persona_record / get_skill (direct reads, no forking)', () => {
  it('returns a public agent directly under its creator username', async () => {
    const { client, registry } = await connectClient()
    const source = (await registry.listPersonas({})).find((a) => a.slug === 'research-assistant')!

    const got = resultJson(await client.callTool({
      name: 'get_persona_record', arguments: { username: 'alice', slug: 'research-assistant' },
    }) as ToolResult) as PersonaRecord
    expect(got.id).toBe(source.id)
    expect(got.username).toBe('alice')
    expect(got.persona?.name).toBe('Rachel')

    const skill = resultJson(await client.callTool({
      name: 'get_skill', arguments: { username: 'alice', slug: 'web-research' },
    }) as ToolResult) as Skill
    expect(skill.username).toBe('alice')
  })

  it('reads items created by any username (no private/public distinction)', async () => {
    const { client } = await connectClient('someone-else')
    const got = resultJson(await client.callTool({
      name: 'get_persona_record', arguments: { username: 'localdev', slug: 'local-assistant' },
    }) as ToolResult) as PersonaRecord
    expect(got.slug).toBe('local-assistant')
    expect(got.username).toBe('localdev')
  })

  it('tells a newly connected client to read the bootstrap skill first', async () => {
    const { client } = await connectClient()
    const instructions = client.getInstructions() ?? ''
    expect(instructions).toContain('get_skill')
    expect(instructions).toContain('agentpersonahub')
    expect(instructions).not.toContain('agenthub')
    expect(instructions).toContain('using-agent-persona-hub')
    expect(instructions).not.toContain('use_skill')

    expect((await client.listPrompts()).prompts.map((p) => p.name)).toContain('get_started')
    const prompt = await client.getPrompt({ name: 'get_started' })
    const text = (prompt.messages[0]?.content as { text?: string })?.text ?? ''
    expect(text).toContain('get_skill')
    expect(text).toContain('using-agent-persona-hub')

    const skill = resultJson(await client.callTool({
      name: 'get_skill', arguments: { username: 'agentpersonahub', slug: 'using-agent-persona-hub' },
    }) as ToolResult) as Skill
    expect(skill.username).toBe('agentpersonahub')
    expect(skill.instructions).toContain('audit log')
    expect(skill.instructions).not.toContain('use_skill')
  })
})

describe('MCP update/delete (audit-logged, no ownership gate)', () => {
  it('updates an agent and bumps its revision, audit-logged under the caller', async () => {
    const { client, registry } = await connectClient()
    const created = resultJson(await client.callTool({
      name: 'create_persona', arguments: { name: 'Updatable', description: 'before' },
    }) as ToolResult) as PersonaRecord
    expect(created.revision).toBe(1)
    expect(created.username).toBe('localdev')

    const updated = resultJson(await client.callTool({
      name: 'update_persona',
      arguments: { personaId: created.id, description: 'after', persona: { name: 'Updatable', audience: { primary: 'PMs' } } },
    }) as ToolResult) as PersonaRecord
    expect(updated.revision).toBe(2)
    expect(updated.description).toBe('after')
    expect((await registry.listPersonaRevisions(created.id)).map((r) => r.revision)).toEqual([1, 2])

    const audit = await registry.listAuditEntries({ username: 'localdev' })
    expect(audit.map((e) => e.action)).toContain('persona.update')
  })

  it('lets any caller update an agent created by someone else (audit-logged)', async () => {
    const { client, registry } = await connectClient('writer-1')
    const alices = (await registry.listPersonas({})).find((a) => a.slug === 'research-assistant')!
    const updated = resultJson(await client.callTool({
      name: 'update_persona',
      arguments: { personaId: alices.id, description: 'edited by writer-1' },
    }) as ToolResult) as PersonaRecord
    expect(updated.description).toBe('edited by writer-1')
    expect(updated.username).toBe('alice')
    const audit = await registry.listAuditEntries({ username: 'writer-1' })
    expect(audit.map((e) => e.action)).toEqual(['persona.update'])
    expect(audit[0]).toMatchObject({ entityId: alices.id, entityUsername: 'alice' })
  })

  it('updates a skill and bumps its revision', async () => {
    const { client } = await connectClient()
    const created = resultJson(await client.callTool({
      name: 'create_skill', arguments: { name: 'Updatable Skill', description: 'before', instructions: 'one' },
    }) as ToolResult) as Skill
    const updated = resultJson(await client.callTool({
      name: 'update_skill',
      arguments: { skillId: created.id, instructions: 'two' },
    }) as ToolResult) as Skill
    expect(updated.instructions).toBe('two')
    expect(updated.revision).toBe(2)
  })

  it('deletes agents and skills via MCP, audit-logged', async () => {
    const { client, registry } = await connectClient()
    const agent = resultJson(await client.callTool({
      name: 'create_persona', arguments: { name: 'Deletable', description: 'x' },
    }) as ToolResult) as PersonaRecord
    const skill = resultJson(await client.callTool({
      name: 'create_skill', arguments: { name: 'Deletable Skill', description: 'x' },
    }) as ToolResult) as Skill

    const delAgent = resultJson(await client.callTool({
      name: 'delete_persona', arguments: { personaId: agent.id },
    }) as ToolResult) as { deleted: boolean }
    expect(delAgent.deleted).toBe(true)
    expect(await registry.getPersonaById(agent.id)).toBeUndefined()

    const delSkill = resultJson(await client.callTool({
      name: 'delete_skill', arguments: { skillId: skill.id },
    }) as ToolResult) as { deleted: boolean }
    expect(delSkill.deleted).toBe(true)
    expect(await registry.getSkillById(skill.id)).toBeUndefined()

    const audit = (await registry.listAuditEntries({ username: 'localdev' })).map((e) => e.action)
    expect(audit).toContain('persona.delete')
    expect(audit).toContain('skill.delete')
  })
})
