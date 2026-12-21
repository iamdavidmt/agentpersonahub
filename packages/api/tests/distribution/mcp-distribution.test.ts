import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createSeededRegistry, type Registry } from '../../src/store/registry.js'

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

async function connectClient() {
  const registry: Registry = await createSeededRegistry()
  // A public Rob with searchable expertise/role, updated to its current draft content.
  const rob = await registry.createPersona('localdev', {
    name: 'Rob',
    description: 'Product advisor for trade-off decisions',
    persona: {
      name: 'Rob',
      role: { title: 'Senior Product Advisor' },
      audience: { primary: 'PMs v1' },
      expertise: { primary: ['Product strategy'] },
    },
    tags: ['product'],
    category: 'productivity',
    licence: 'MIT',
  })
  await registry.updatePersona(rob.id, 'localdev', {
    persona: {
      name: 'Rob',
      role: { title: 'Senior Product Advisor' },
      audience: { primary: 'Founders v2' },
      expertise: { primary: ['Product strategy'] },
    },
  })
  const server = createMcpServer(registry, 'localdev')
  const [ct, st] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'agenthub-distribution-test', version: '0.0.1' })
  await server.connect(st)
  await client.connect(ct)
  return { client: client!, registry, rob }
}

describe('MCP distribution tools', () => {
  it('advertises the distribution tools and prompt', async () => {
    const { client } = await connectClient()
    const toolNames = (await client.listTools()).tools.map((t) => t.name)
    for (const name of ['list_personas', 'search_personas', 'get_persona', 'get_persona_file', 'get_persona_bundle']) {
      expect(toolNames).toContain(name)
    }
    expect((await client.listPrompts()).prompts.map((p) => p.name)).toContain('load_persona')
  })

  it('lists personas with author/tag filters', async () => {
    const { client } = await connectClient()
    const all = resultJson(await client.callTool({ name: 'list_personas', arguments: {} }) as ToolResult) as Array<{ slug: string; author?: string }>
    expect(all.map((p) => p.slug)).toEqual(expect.arrayContaining(['research-assistant', 'rob']))

    const byAlice = resultJson(await client.callTool({ name: 'list_personas', arguments: { author: 'alice' } }) as ToolResult) as Array<{ slug: string }>
    expect(byAlice.map((p) => p.slug)).toContain('research-assistant')
    expect(byAlice.map((p) => p.slug)).not.toContain('rob')
  })

  it('searches by expertise and role', async () => {
    const { client } = await connectClient()
    const byExpertise = resultJson(await client.callTool({ name: 'search_personas', arguments: { query: 'strategy' } }) as ToolResult) as Array<{ slug: string }>
    expect(byExpertise.map((p) => p.slug)).toContain('rob')
    const byRole = resultJson(await client.callTool({ name: 'search_personas', arguments: { query: 'Senior Product Advisor' } }) as ToolResult) as Array<{ slug: string }>
    expect(byRole.map((p) => p.slug)).toContain('rob')
  })

  it('gets the current persona (version pinning was removed)', async () => {
    const { client } = await connectClient()
    const current = resultJson(await client.callTool({
      name: 'get_persona', arguments: { id: 'rob' },
    }) as ToolResult) as { persona?: { audience?: { primary?: string } } }
    expect(current.persona?.audience?.primary).toBe('Founders v2')
    expect(current).not.toHaveProperty('version')

    // A stale version argument is ignored; the current persona still returns.
    const withStale = resultJson(await client.callTool({
      name: 'get_persona', arguments: { id: 'rob', version: '9.9.9' },
    }) as ToolResult) as { persona?: { audience?: { primary?: string } } }
    expect(withStale.persona?.audience?.primary).toBe('Founders v2')
  })

  it('gets individual files and rejects traversal', async () => {
    const { client } = await connectClient()
    const file = resultJson(await client.callTool({
      name: 'get_persona_file', arguments: { id: 'rob', path: 'persona/audience.md' },
    }) as ToolResult) as { path: string; content: string }
    expect(file.path).toBe('persona/audience.md')
    expect(file.content).toContain('Founders v2')

    for (const bad of ['../secret', 'persona/../../etc/passwd', '/etc/passwd', 'persona\\..\\secret']) {
      const result = await client.callTool({
        name: 'get_persona_file', arguments: { id: 'rob', path: bad },
      }) as ToolResult
      expect(result.isError).toBe(true)
    }
    const missing = await client.callTool({
      name: 'get_persona_file', arguments: { id: 'rob', path: 'persona/nope.md' },
    }) as ToolResult
    expect(missing.isError).toBe(true)
  })

  it('gets platform bundles', async () => {
    const { client } = await connectClient()
    const oc = resultJson(await client.callTool({
      name: 'get_persona_bundle', arguments: { id: 'rob', format: 'opencode' },
    }) as ToolResult) as { format: string; files: Record<string, string> }
    expect(oc.format).toBe('opencode')
    expect(Object.keys(oc.files)).toContain('adapters/opencode/rob.md')

    const kilo = resultJson(await client.callTool({
      name: 'get_persona_bundle', arguments: { id: 'rob', format: 'kilo' },
    }) as ToolResult) as { format: string; files: Record<string, string> }
    expect(kilo.format).toBe('kilo')
    expect(Object.keys(kilo.files)).toContain('adapters/kilo/rob.md')

    const claw = resultJson(await client.callTool({
      name: 'get_persona_bundle', arguments: { id: 'rob', format: 'openclaw' },
    }) as ToolResult) as { files: Record<string, string> }
    expect(Object.keys(claw.files)).toEqual(expect.arrayContaining([
      'adapters/openclaw/SOUL.md', 'adapters/openclaw/IDENTITY.md', 'adapters/openclaw/AGENTS.md',
    ]))
  })

  it('never exposes another creator\'s private persona', async () => {
    const { client } = await connectClient()
    const result = await client.callTool({
      name: 'get_persona', arguments: { id: 'alice-private-notes' },
    }) as ToolResult
    expect(result.isError).toBe(true)
    const listed = resultJson(await client.callTool({ name: 'list_personas', arguments: {} }) as ToolResult) as Array<{ slug: string }>
    expect(listed.map((p) => p.slug)).not.toContain('alice-private-notes')
  })
})

describe('MCP persona resources and prompt', () => {
  it('reads the catalog and persona resources', async () => {
    const { client } = await connectClient()
    const catalog = await client.readResource({ uri: 'personas://catalog' })
    const catalogText = (catalog.contents[0] as { text?: string }).text ?? ''
    expect(JSON.parse(catalogText).personas.map((p: { slug: string }) => p.slug)).toEqual(
      expect.arrayContaining(['research-assistant', 'rob']),
    )

    const persona = await client.readResource({ uri: 'personas://rob/persona' })
    expect((persona.contents[0] as { text?: string }).text).toContain('Founders v2')

    const manifest = await client.readResource({ uri: 'personas://rob/manifest' })
    expect((manifest.contents[0] as { text?: string }).text).toContain('schema_version: "1.0"')

    const audience = await client.readResource({ uri: 'personas://rob/audience' })
    expect((audience.contents[0] as { text?: string }).text).toContain('Founders v2')

    // Pinned-version resources were removed with publishing
    await expect(client.readResource({ uri: 'personas://rob/versions/1.0.0/persona' })).rejects.toThrow()
  })

  it('refuses private resources of other creators', async () => {
    const { client } = await connectClient()
    await expect(client.readResource({ uri: 'personas://alice-private-notes/persona' })).rejects.toThrow()
  })

  it('exposes a load_persona prompt with safe adoption instructions', async () => {
    const { client } = await connectClient()
    const prompt = await client.getPrompt({ name: 'load_persona', arguments: { persona: 'rob' } })
    const text = (prompt.messages[0]?.content as { text?: string })?.text ?? ''
    expect(text).toContain('personas://rob/manifest')
    expect(text).toContain('safety')
    expect(text).toContain('get_skill')
    expect(text).not.toContain('use_agent')
  })
})
