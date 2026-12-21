import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createLocalServer, type LocalServer } from '../../src/local.js'
import { createSeededRegistry } from '../../src/store/registry.js'
import type { PersonaRecord } from '@agenthub/shared'

type ToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
}

let server: LocalServer | undefined
let client: Client | undefined

afterEach(async () => {
  await client?.close()
  client = undefined
  await server?.close()
  server = undefined
})

describe('MCP over Streamable HTTP', () => {
  it('lets a real MCP client connect, list tools and create an agent visible over REST', async () => {
    const registry = await createSeededRegistry()
    server = await createLocalServer(registry, 0)

    client = new Client({ name: 'agenthub-http-test', version: '0.0.1' })
    const transport = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`))
    await client.connect(transport)

    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toContain('create_persona')

    const result = await client.callTool({
      name: 'create_persona',
      arguments: { name: 'Over HTTP', description: 'made via MCP HTTP' },
    }) as ToolResult
    const text = result.content.find((c) => c.type === 'text')?.text
    const agent = JSON.parse(text ?? '{}') as PersonaRecord
    expect(agent.name).toBe('Over HTTP')

    // Same store: the REST API sees the MCP-created agent
    const res = await fetch(`${server.url}/personas?scope=mine`)
    const mine = await res.json() as PersonaRecord[]
    expect(mine.map((a) => a.name)).toContain('Over HTTP')

    await client.close()
    client = undefined
  }, 15000)

  it('serves the REST health route on the same port', async () => {
    server = await createLocalServer(await createSeededRegistry(), 0)
    const res = await fetch(`${server.url}/health`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { status: string; version: string }
    expect(body.status).toBe('ok')
    expect(typeof body.version).toBe('string')
  }, 15000)
})
