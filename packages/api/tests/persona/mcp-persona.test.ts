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
afterEach(async () => { await client?.close() })

async function connectClient() {
  const registry = await createSeededRegistry()
  const server = createMcpServer(registry, 'localdev')
  const [ct, st] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'agenthub-test', version: '0.0.1' })
  await server.connect(st)
  await client.connect(ct)
  return { client: client!, registry }
}

const ROB_PERSONA = {
  name: 'Rob',
  audience: { primary: 'PMs', relationship: 'advisor' },
  personalityProfile: { traits: ['Calm'] },
  expertise: { primary: ['Product'] },
}

describe('MCP persona tools', () => {
  it('advertises persona export/import tools', async () => {
    const { client } = await connectClient()
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toContain('get_persona_bundle')
    expect(names).toContain('import_persona_bundle')
  })

  it('creates an agent with a structured persona via MCP', async () => {
    const { client, registry } = await connectClient()
    const result = resultJson(await client.callTool({
      name: 'create_persona',
      arguments: { name: 'Rob', description: 'Advisor', persona: ROB_PERSONA },
    }) as ToolResult) as PersonaRecord
    expect(result.persona?.audience?.primary).toBe('PMs')
    expect(result.persona?.expertise?.primary).toEqual(['Product'])
    expect((await registry.getPersonaById(result.id))?.persona?.name).toBe('Rob')
  })

  it('exports a portable bundle via MCP', async () => {
    const { client } = await connectClient()
    const created = resultJson(await client.callTool({
      name: 'create_persona',
      arguments: { name: 'Rob2', description: 'Advisor', persona: ROB_PERSONA },
    }) as ToolResult) as PersonaRecord
    const bundle = resultJson(await client.callTool({
      name: 'get_persona_bundle', arguments: { id: created.id },
    }) as ToolResult) as { files: Record<string, string> }
    expect(bundle.files['persona.md']).toContain('## Audience')
    expect(bundle.files['manifest.json']).toContain('agenthub-persona')
  })

  it('imports a portable bundle via MCP', async () => {
    const { client, registry } = await connectClient()
    const markdown = [
      '---',
      'slug: imported-rob',
      'name: ImportedRob',
      'description: Imported via MCP',
      '---',
      '',
      '# ImportedRob',
      '',
      '## Audience',
      '- Primary audience: Founders',
      '- Relationship: mentor',
      '',
    ].join('\n')
    const created = resultJson(await client.callTool({
      name: 'import_persona_bundle', arguments: { files: { 'persona.md': markdown } },
    }) as ToolResult) as PersonaRecord
    expect(created.name).toBe('ImportedRob')
    expect(created.persona?.audience?.primary).toBe('Founders')
    expect((await registry.getPersonaById(created.id))?.persona?.audience?.relationship).toBe('mentor')
  })
})
