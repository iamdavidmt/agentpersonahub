import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createApp } from '../../src/app.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createRegistryForLocalDev } from '../../src/store/factory.js'
import { InMemoryRegistry } from '../../src/store/registry.js'
import { AGENTHUB_MCP_SKILL } from '@agenthub/shared'

let client: Client | undefined
afterEach(async () => { await client?.close() })

describe('empty-registry setup (#35)', () => {
  it('llms.txt accounts for a fresh instance with no skills or personas', async () => {
    const app = createApp({ registry: new InMemoryRegistry() })
    const res = await app.request('/llms.txt')
    expect(res.status).toBe(200)
    const text = await res.text()
    // Fresh-instance behaviour is stated up front, not left to fail on get_skill
    expect(text).toContain('no personas or skills')
    expect(text).toContain('Empty')
    // A missing bootstrap skill is a continue-directly case, not a dead end
    expect(text).toContain('not found')
    expect(text).toContain('continue with these llms.txt instructions directly')
    expect(text).toContain('create_persona')
    // #34: the handle in llms.txt uses the agentpersonahub name
    expect(text).toContain('agentpersonahub')
    expect(text).not.toContain('agenthub')
  })

  it('MCP initialize instructions and get_started prompt account for empty registries', async () => {
    const registry = new InMemoryRegistry()
    const server = createMcpServer(registry, 'localdev')
    const [ct, st] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'agentpersonahub-test', version: '0.0.1' })
    await server.connect(st)
    await client.connect(ct)

    const instructions = client.getInstructions() ?? ''
    expect(instructions).toContain('get_skill')
    expect(instructions).toContain('agentpersonahub')
    expect(instructions).not.toContain('agenthub')
    expect(instructions).toContain('not found')
    expect(instructions).toContain('no personas or skills')

    const prompt = await client.getPrompt({ name: 'get_started' })
    const text = (prompt.messages[0]?.content as { text?: string })?.text ?? ''
    expect(text).toContain('agentpersonahub')
    expect(text).not.toContain('agenthub')
    expect(text).toContain('not found')
    expect(text).toContain('continue')
  })

  it('local-dev startup seeds only the bootstrap skill on an otherwise empty registry', async () => {
    const registry = await createRegistryForLocalDev({ STORAGE: 'memory' })
    expect(await registry.listPersonas({})).toEqual([])
    const skills = await registry.listSkills({})
    expect(skills.map((s) => `${s.username}/${s.slug}`)).toEqual([
      `${AGENTHUB_MCP_SKILL.username}/${AGENTHUB_MCP_SKILL.slug}`,
    ])
    expect(skills[0]?.instructions).toContain('empty')
  })
})
