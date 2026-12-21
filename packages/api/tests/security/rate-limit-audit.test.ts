import { describe, it, expect, vi, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createApp } from '../../src/app.js'
import { createMcpServer } from '../../src/mcp/server.js'
import { createSeededRegistry } from '../../src/store/registry.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('rate limiting', () => {
  it('limits the general API per caller with 429 + Retry-After', async () => {
    vi.stubEnv('RATE_LIMIT_MAX', '3')
    vi.stubEnv('RATE_LIMIT_WINDOW_MS', '60000')
    const app = createApp({ registry: await createSeededRegistry() })
    for (let i = 0; i < 3; i++) {
      const res = await app.request('/personas')
      expect(res.status).toBe(200)
    }
    const limited = await app.request('/personas')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
    const body = await limited.json() as { code: string }
    expect(body.code).toBe('RATE_LIMITED')
  })

  it('applies a stricter bucket to persona distribution endpoints', async () => {
    vi.stubEnv('RATE_LIMIT_MAX', '100')
    vi.stubEnv('RATE_LIMIT_DISTRIBUTION_MAX', '2')
    vi.stubEnv('RATE_LIMIT_WINDOW_MS', '60000')
    const registry = await createSeededRegistry()
    const app = createApp({ registry })
    const rob = await registry.createPersona('localdev', {
      name: 'Rob', description: 'x', persona: { name: 'Rob' },
    })
    for (let i = 0; i < 2; i++) {
      const res = await app.request(`/personas/${rob.id}/persona/export?format=markdown`)
      expect(res.status).toBe(200)
    }
    const limited = await app.request(`/personas/${rob.id}/persona/export?format=markdown`)
    expect(limited.status).toBe(429)
    // General endpoints unaffected by the distribution bucket
    const general = await app.request('/personas')
    expect(general.status).toBe(200)
  })

  it('exempts /health', async () => {
    vi.stubEnv('RATE_LIMIT_MAX', '2')
    const app = createApp({ registry: await createSeededRegistry() })
    for (let i = 0; i < 5; i++) {
      expect((await app.request('/health')).status).toBe(200)
    }
  })
})

describe('audit log (mutation attribution)', () => {
  it('records REST mutations under the X-Username caller, newest first', async () => {
    const registry = await createSeededRegistry()
    const app = createApp({ registry })
    const headers = { 'Content-Type': 'application/json', 'X-Username': 'ada' }
    const created = await (await app.request('/personas', {
      method: 'POST', headers, body: JSON.stringify({ name: 'Audited', description: 'x' }),
    })).json() as { id: string }
    await app.request(`/personas/${created.id}`, {
      method: 'PUT', headers, body: JSON.stringify({ description: 'y' }),
    })
    // Reads are not audit-logged; only mutations are.
    await app.request(`/personas/${created.id}/persona/export?format=markdown`, { headers: { 'X-Username': 'ada' } })
    await app.request(`/personas/${created.id}`, { method: 'DELETE', headers: { 'X-Username': 'ada' } })

    const entries = await registry.listAuditEntries({ username: 'ada' })
    expect(entries.map((e) => e.action)).toEqual(['persona.delete', 'persona.update', 'persona.create'])
    expect(entries.every((e) => e.entityId === created.id && e.entityUsername === 'ada')).toBe(true)

    const viaApi = await (await app.request('/audit?username=ada')).json() as Array<{ action: string }>
    expect(viaApi.map((e) => e.action)).toEqual(['persona.delete', 'persona.update', 'persona.create'])
  })

  it('records MCP mutations under the connection username', async () => {
    const registry = await createSeededRegistry()
    const server = createMcpServer(registry, 'localdev')
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'audit-test', version: '0.0.1' })
    await server.connect(st)
    await client.connect(ct)
    try {
      const created = JSON.parse(
        ((await client.callTool({
          name: 'create_persona', arguments: { name: 'Mcp Audited', description: 'x' },
        }) as ToolResult).content[0]?.text ?? '{}'),
      ) as { id: string }
      await client.callTool({
        name: 'delete_persona', arguments: { personaId: created.id },
      })
      const entries = (await registry.listAuditEntries({ username: 'localdev', entityType: 'persona' }))
        .filter((e) => e.entityId === created.id)
      expect(entries.map((e) => e.action)).toEqual(['persona.delete', 'persona.create'])
    } finally {
      await client.close()
    }
  })
})

type ToolResult = { content: Array<{ text?: string }> }
